"""A clock for tests of scripts that pause between retries."""


class FakeTime:
    """Stands in for the script's time module: a pause only moves this clock forward."""

    def __init__(self):
        self.now = 0.0
        self.pauses = []

    def monotonic(self):
        return self.now

    def sleep(self, seconds):
        self.pauses.append(seconds)
        self.now += seconds
