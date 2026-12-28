"""Types into the real interactive screen: setup, lessons, blocked commands. Needs: pip install pyte."""
import fcntl, json, os, pty, re, select, signal, struct, subprocess, sys, tempfile, termios, time
from pathlib import Path
import pyte

ROOT = Path(__file__).resolve().parent.parent
BIN = os.path.abspath(os.environ.get("COACH_BIN", str(ROOT / "bin/english-coach")))
VERBOSE = "-v" in sys.argv
signal.alarm(60)


class Session:
    def __init__(self, home, args=()):
        self.screen = pyte.Screen(100, 34)
        self.stream = pyte.ByteStream(self.screen)
        self.raw = b""
        env = {"HOME": home, "PATH": os.environ["PATH"], "TERM": "xterm-256color", "LANG": "C.UTF-8", "COACH_HOME": home + "/coach"}
        if "COACH_PI" in os.environ:
            env["COACH_PI"] = os.environ["COACH_PI"]
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 34, 100, 0, 0))
            os.chdir(home)
            os.execve(BIN, [BIN, *args], env)

    def text(self):
        # Wide characters leave an empty cell behind them, which pyte's display already skips.
        return "\n".join(line.rstrip() for line in self.screen.display if line.strip())

    def pump(self, seconds):
        if not select.select([self.fd], [], [], seconds)[0]:
            return True
        try:
            data = os.read(self.fd, 65536)
        except OSError:
            return False
        self.raw += data
        try:
            self.stream.feed(data)
        except Exception:
            pass  # pyte does not know every modern escape sequence
        return bool(data)

    def expect(self, pattern, seconds=12, absent=False):
        end = time.time() + seconds
        while time.time() < end:
            if bool(re.search(pattern, self.text())) != absent:
                if VERBOSE:
                    print(f"\n===== {pattern}\n{self.text()}")
                return
            if not self.pump(0.05):
                break
        raise AssertionError(f"{'still' if absent else 'never'} on screen: {pattern}\n{self.text()}")

    def send(self, text):
        os.write(self.fd, text.encode())

    def type(self, text):
        self.send(text)
        self.expect(re.escape(text[-20:]))
        self.send("\r")

    def quit(self):
        self.type("/quit")
        end = time.time() + 10
        while self.pump(0.1) and time.time() < end:
            pass
        status = os.waitpid(self.pid, 0)[1]
        assert status == 0, f"exit status {status}"

    def close(self):
        try:
            os.kill(self.pid, signal.SIGKILL)
            os.waitpid(self.pid, 0)
        except (ProcessLookupError, ChildProcessError):
            pass


mock = subprocess.Popen(["node", str(ROOT / "test/mock-server.ts")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
home = tempfile.mkdtemp(prefix="coach-tui-")
session = Session(home)
try:
    origin = mock.stdout.readline().strip()
    s = session
    s.expect(r"選 1、2 或 3"); s.send("\r")
    s.expect(r"API 網址"); s.send("10.0.0.5\r")
    s.expect(r"開頭"); s.send(origin + "/v1\r")
    s.expect(r"模型名稱"); s.send("mock\r")
    s.expect(r"API 金鑰"); s.send("test-key\r")
    s.expect(r"English Coach 英語讀寫教練")
    s.expect(r"/write.*寫作")

    s.type("/progress"); s.expect(r"練習：共 0 天")
    s.send("/sha"); s.expect(r"/sha"); s.pump(0.3); s.expect(r"Share session", absent=True)
    s.send("re\r"); s.expect(r"這個功能已關閉")
    s.send("/login\r"); s.expect(r"這個功能已關閉")
    s.type("!touch pwned"); s.expect(r"不執行系統指令")
    s.type("He is good at cook noodles"); s.expect(r"Good job!"); s.expect(r"記下 1 個錯誤，明天起複習：good at cook → good at cooking")
    s.type("/progress"); s.expect(r"練習：共 1 天"); s.expect(r"記錄 1 個")
    s.type("/review"); s.expect(r"今天沒有要複習的錯誤")

    # Make the saved mistake due, then start a fresh conversation.
    path = Path(home, "coach/progress.json")
    data = json.loads(path.read_text()); data["mistakes"][0].update(due="2020-01-01", lastSeen="2020-01-01"); path.write_text(json.dumps(data))
    s.type("/new"); s.expect(r"今天有 1 個錯誤要複習")
    s.type("/review"); s.expect(r"LESSON review with saved mistake")
    s.type("He is good at cooking"); s.expect(r"複習結果：答對，下次複習")
    # The same mistake is due again on another day, but this conversation has already asked about it.
    data = json.loads(path.read_text()); data["mistakes"][0]["due"] = "2020-01-01"; path.write_text(json.dumps(data))
    s.type("Yesterday I go out"); s.expect(r"記下 1 個錯誤，明天起複習：I go → I went")
    s.type("/test"); s.expect(r"LESSON short level test")
    s.type("1 b 2 c, I go"); s.expect(r"記下 1 個錯誤，明天起複習：I go → I went\n.*程度記成 A2")
    s.type("/write"); s.expect(r"LESSON writing")
    assert "Start a" not in s.text(), "lesson instructions are visible"
    # Leaving at once must not lose the record of the last message.
    s.type("hello again, I go"); s.expect(r"hello again, I go\n(.*\n)*.*Good job!")
    assert json.loads(path.read_text())["mistakes"][1]["count"] == 2, "the reply waited for the records"
    s.quit()
    saved = json.loads(path.read_text())
    assert [(m["wrong"], m["count"], m["step"]) for m in saved["mistakes"]] == [("good at cook", 1, 1), ("I go", 3, 0)], saved
    assert saved["profile"]["level"] == "A2", saved

    # -c brings the last conversation back.
    assert b"test-key" not in s.raw, "the key was shown on screen"
    session = s = Session(home, args=["-c"])
    s.expect(r"hello again"); s.quit()

    assert b"test-key" not in s.raw, "the key was shown on screen"
    assert not list(Path(home).rglob("pwned")), "a shell command ran"
    assert os.stat(home + "/coach/config.env").st_mode & 0o777 == 0o600
    print("ok: interactive session")
finally:
    session.close()
    mock.stdin.close()
    mock.wait(5)
