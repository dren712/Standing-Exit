"""Unit tests for the keeper's plan decoding and due logic. Run: python3 scripts/test_keeper.py"""
import struct
import unittest
from unittest import mock

import keeper


def plan_bytes(status=1, long=True, news_on=0, close_at=0, market=b"\x07" * 32):
    d = bytearray(keeper.PLAN_LEN)
    d[0:32] = b"\x01" * 32
    d[64:96] = b"\x02" * 32
    d[168], d[169], d[174] = status, 1 if long else 0, news_on
    struct.pack_into("<q", d, 192, close_at)
    if news_on:
        d[200:232] = market
    return bytes(d)


class KeeperTest(unittest.TestCase):
    def test_decode(self):
        p = keeper.decode("P", plan_bytes(close_at=1234, news_on=1))
        self.assertEqual((p["status"], p["long"], p["close_at"], p["news_on"]), (1, True, 1234, 1))
        self.assertEqual(p["news_market"], keeper.b58(b"\x07" * 32))
        self.assertEqual(keeper.kind(p), "news")

    def test_time_exit_due_only_after_close_time(self):
        p = keeper.decode("P", plan_bytes(close_at=1000))
        self.assertEqual(keeper.kind(p), "time")
        self.assertFalse(keeper.due(p, 999))
        self.assertTrue(keeper.due(p, 1000))

    def test_closed_and_triggered(self):
        self.assertFalse(keeper.due(keeper.decode("P", plan_bytes(status=keeper.CLOSED, close_at=1)), 10))
        self.assertTrue(keeper.due(keeper.decode("P", plan_bytes(status=keeper.TRIGGERED)), 0))

    def test_news_exit_waits_for_world_settlement(self):
        p = keeper.decode("P", plan_bytes(news_on=1))
        with mock.patch.object(keeper, "world_settled", return_value=False):
            self.assertFalse(keeper.due(p, 10**10))
        with mock.patch.object(keeper, "world_settled", return_value=True):
            self.assertTrue(keeper.due(p, 0))

    def test_news_exit_deadline_is_due_without_world(self):
        p = keeper.decode("P", plan_bytes(news_on=1, close_at=1000))
        with mock.patch.object(keeper, "world_settled", return_value=False) as settled:
            self.assertTrue(keeper.due(p, 1000))
            settled.assert_not_called()  # the World account may be gone; it is not read
            self.assertFalse(keeper.due(p, 999))

    def test_result_filters_by_owner_and_time(self):
        keeper.state["events"] = [{"owner": "A", "at": 50, "text": "closed"}, {"owner": "B", "at": 90, "text": "closed"}]
        self.assertIsNone(keeper.result("A", 60))
        self.assertEqual(keeper.result("B", 60)["at"], 90)

    def test_result_waits_for_a_final_event(self):
        keeper.state["events"] = [{"owner": "A", "at": 90, "text": "partly closed", "final": False}]
        self.assertIsNone(keeper.result("A", 60))


ERR = "Error processing Instruction 1: custom program error: {}"


class OutcomeTest(unittest.TestCase):
    def test_outcomes(self):
        self.assertEqual(keeper.outcome(True, ["act: ok SIG", "status=3 reason=1"], False), "closed")
        self.assertEqual(keeper.outcome(True, ["act: ok SIG", "status=2 reason=1"], False), "partial")
        self.assertEqual(keeper.outcome(False, [ERR.format("0x6a")], False), "already_closed")
        self.assertEqual(keeper.outcome(False, [ERR.format("0x6d")], True), "left_open")
        self.assertEqual(keeper.outcome(False, [ERR.format("0x6d")], False), "early")
        self.assertEqual(keeper.outcome(False, [ERR.format("0x65")], False), "refused")
        self.assertEqual(keeper.outcome(False, [ERR.format("0x66")], False), "retry")  # stale price
        self.assertEqual(keeper.outcome(False, ["Program failed to complete"], False), "retry")
        self.assertEqual(keeper.outcome(False, [], False), "retry")


class HandleTest(unittest.TestCase):
    def setUp(self):
        keeper._done.clear()
        keeper._tries.clear()
        keeper.state["events"] = []
        self.now = 1000.0
        self.p = keeper.decode("P", plan_bytes(close_at=1))
        self.p["symbol"] = "AVGO"

    def send(self, *results):
        calls = []
        replies = iter(results)

        def lab(*args, owner):
            calls.append(args)
            return next(replies)
        with mock.patch.object(keeper, "lab", lab):
            keeper.handle(self.p, 0, clock=lambda: self.now)
        return calls

    def test_transient_failure_is_retried_after_a_pause_then_closes(self):
        self.send((False, ["Program failed to complete"]))
        self.assertNotIn("P", keeper._done)
        self.assertEqual(keeper.result(keeper.b58(b"\x01" * 32), 0), None)
        self.assertEqual(self.send(), [])  # still inside the pause: nothing sent
        self.now += keeper.MAX_BACKOFF_SECS
        self.send((True, ["act: ok SIG", "status=3"]))
        self.assertEqual(keeper._done["P"], "closed")
        self.assertEqual(keeper.state["events"][0]["sig"], "SIG")

    def test_partial_fill_is_sent_again(self):
        self.send((True, ["act: ok SIG", "status=2"]))
        self.assertNotIn("P", keeper._done)
        self.now += keeper.MAX_BACKOFF_SECS
        self.send((True, ["act: ok SIG2", "status=3"]))
        self.assertEqual(keeper._done["P"], "closed")

    def test_gives_up_after_max_tries(self):
        for _ in range(keeper.MAX_TRIES):
            self.send((False, ["blockhash not found"]))
            self.now += keeper.MAX_BACKOFF_SECS
        self.assertEqual(keeper._done["P"], "gave_up")
        self.assertFalse(keeper.state["events"][0]["ok"])

    def test_lasting_refusal_gives_up_at_once(self):
        self.send((False, [ERR.format("0x65")]))
        self.assertEqual(keeper._done["P"], "gave_up")
        self.assertIn("wrong market", keeper.state["events"][0]["text"])

    def test_closed_by_someone_else_counts_as_closed(self):
        self.send((False, [ERR.format("0x6a")]))
        self.assertEqual(keeper._done["P"], "closed")

    def test_early_refusal_retries_within_the_window_only(self):
        self.send((False, [ERR.format("0x6d")]))
        self.assertNotIn("P", keeper._done)
        self.now += keeper.RETRY_SECS
        self.send((False, [ERR.format("0x6d")]))
        self.assertEqual(keeper._done["P"], "gave_up")

    def test_news_other_result_leaves_the_position_open(self):
        self.p = keeper.decode("P", plan_bytes(news_on=1))
        self.p["symbol"] = "SOL"
        calls = self.send((False, [ERR.format("0x6d")]))
        self.assertEqual(calls[0][0], "news")
        self.assertEqual(keeper._done["P"], "left_open")

    def test_news_other_result_with_a_deadline_waits_for_it(self):
        self.p = keeper.decode("P", plan_bytes(news_on=1, close_at=5000))
        self.p["symbol"] = "SOL"
        self.send((False, [ERR.format("0x6d")]))
        self.assertNotIn("P", keeper._done)
        self.assertEqual(self.send(), [])  # before the deadline: nothing sent
        self.now = 5000
        with mock.patch.object(keeper, "lab", return_value=(True, ["act: ok SIG", "status=3"])) as lab:
            keeper.handle(self.p, 5000, clock=lambda: self.now)
        self.assertEqual(lab.call_args[0][0], "act")
        self.assertEqual(keeper._done["P"], "closed")

    def test_news_plan_past_its_deadline_sends_the_plain_close(self):
        self.p = keeper.decode("P", plan_bytes(news_on=1, close_at=500))
        self.p["symbol"] = "SOL"
        with mock.patch.object(keeper, "lab", return_value=(True, ["act: ok SIG", "status=3"])) as lab:
            keeper.handle(self.p, 600, clock=lambda: self.now)
        self.assertEqual(lab.call_args[0][0], "act")
        self.assertIn("close time reached", keeper.state["events"][0]["text"])


if __name__ == "__main__":
    unittest.main()
