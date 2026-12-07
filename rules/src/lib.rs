//! The exit rules of a Standing Exit plan, as pure functions.
//!
//! The Solana program and the practice mode both call this crate, so a
//! practice plan decides exactly what the program would decide.
#![no_std]

/// Seconds after a period boundary during which the closing price is read.
pub const WINDOW_SECS: i64 = 30;
/// The reading window is split into this many equal buckets.
pub const BUCKETS: usize = 3;
pub const BUCKET_SECS: i64 = WINDOW_SECS / BUCKETS as i64;
/// Round-trip taker fee the time rule adds to the entry price, in basis points.
pub const ROUND_TRIP_FEE_BPS: u64 = 7;
/// The closing order may fill at most this far from the price read, in basis points.
pub const CLOSE_BOUND_BPS: u64 = 50;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rules {
    pub long: bool,
    pub entry_ticks: u64,
    pub start_ts: i64,
    pub period_secs: i64,
    /// Time rule: close if not in profit when this many periods have ended. 0 = off.
    pub time_periods: u32,
    /// Level rule: close if a period ends beyond this price. 0 = off.
    pub level_ticks: u64,
    /// Scheduled rule: close at this unix time, win or lose (e.g. before earnings). 0 = off.
    pub close_at_ts: i64,
}

/// Prices read after one period boundary. `period` counts ended periods, from 1.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Reading {
    pub period: u32,
    pub buckets: [u64; BUCKETS],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Time = 1,
    Level = 2,
    Scheduled = 3,
}

/// True once the scheduled close time has come.
pub fn scheduled_due(rules: &Rules, now: i64) -> bool {
    rules.close_at_ts != 0 && now >= rules.close_at_ts
}

/// Which ended period and bucket a reading taken at `now` belongs to, if any.
pub fn reading_slot(rules: &Rules, now: i64) -> Option<(u32, usize)> {
    let elapsed = now.checked_sub(rules.start_ts)?;
    if elapsed < rules.period_secs || rules.period_secs < WINDOW_SECS {
        return None;
    }
    let offset = elapsed % rules.period_secs;
    if offset >= WINDOW_SECS {
        return None;
    }
    let period = u32::try_from(elapsed / rules.period_secs).ok()?;
    Some((period, (offset / BUCKET_SECS) as usize))
}

/// True once no more prices can be added to `reading`.
pub fn is_final(rules: &Rules, reading: &Reading, now: i64) -> bool {
    if reading.period == 0 {
        return false;
    }
    let window_end = rules.start_ts + reading.period as i64 * rules.period_secs + WINDOW_SECS;
    now >= window_end || reading.buckets.iter().all(|b| *b != 0)
}

/// The period's closing price: the middle of three readings. With two, the
/// one less likely to close the trade. With fewer, none: the plan does not act.
pub fn closing_price(long: bool, buckets: &[u64; BUCKETS]) -> Option<u64> {
    let mut seen = [0u64; BUCKETS];
    let mut n = 0;
    for b in buckets.iter().filter(|b| **b != 0) {
        seen[n] = *b;
        n += 1;
    }
    seen[..n].sort_unstable();
    match n {
        3 => Some(seen[1]),
        2 if long => Some(seen[1]),
        2 => Some(seen[0]),
        _ => None,
    }
}

/// The price a trade must be beyond to count as in profit after fees.
pub fn profit_threshold(rules: &Rules) -> u64 {
    let fee = (rules.entry_ticks as u128 * ROUND_TRIP_FEE_BPS as u128).div_ceil(10_000) as u64;
    if rules.long {
        rules.entry_ticks.saturating_add(fee)
    } else {
        rules.entry_ticks.saturating_sub(fee)
    }
}

/// What a finished reading means for the plan. `time_done` says the time rule
/// has already been checked once; it is checked at the first finished reading
/// at or after its period and never again.
pub fn decide(rules: &Rules, reading: &Reading, time_done: bool) -> (Option<Reason>, bool) {
    let Some(price) = closing_price(rules.long, &reading.buckets) else {
        return (None, time_done);
    };
    let time_due = rules.time_periods != 0 && !time_done && reading.period >= rules.time_periods;
    if time_due {
        let threshold = profit_threshold(rules);
        let in_profit = if rules.long { price > threshold } else { price < threshold };
        if !in_profit {
            return (Some(Reason::Time), true);
        }
    }
    let beyond = rules.level_ticks != 0
        && if rules.long { price < rules.level_ticks } else { price > rules.level_ticks };
    (beyond.then_some(Reason::Level), time_done || time_due)
}

/// Worst price the closing order may fill at.
pub fn close_bound(long: bool, price: u64) -> u64 {
    let slack = (price as u128 * CLOSE_BOUND_BPS as u128 / 10_000) as u64;
    if long { price.saturating_sub(slack).max(1) } else { price.saturating_add(slack) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(long: bool) -> Rules {
        Rules { long, entry_ticks: 100_000, start_ts: 1_000, period_secs: 900, time_periods: 12, level_ticks: 99_000, close_at_ts: 0 }
    }
    fn reading(period: u32, buckets: [u64; 3]) -> Reading {
        Reading { period, buckets }
    }

    #[test]
    fn readings_belong_to_the_30_seconds_after_a_boundary() {
        let r = rules(true);
        assert_eq!(reading_slot(&r, 1_000 + 899), None);
        assert_eq!(reading_slot(&r, 1_000 + 900), Some((1, 0)));
        assert_eq!(reading_slot(&r, 1_000 + 919), Some((1, 1)));
        assert_eq!(reading_slot(&r, 1_000 + 929), Some((1, 2)));
        assert_eq!(reading_slot(&r, 1_000 + 930), None);
        assert_eq!(reading_slot(&r, 1_000 + 12 * 900 + 5), Some((12, 0)));
        assert_eq!(reading_slot(&r, 999), None);
    }

    #[test]
    fn closing_price_is_the_middle_reading() {
        assert_eq!(closing_price(true, &[5, 9, 7]), Some(7));
        assert_eq!(closing_price(true, &[5, 0, 7]), Some(7));
        assert_eq!(closing_price(false, &[5, 0, 7]), Some(5));
        assert_eq!(closing_price(true, &[5, 0, 0]), None);
        assert_eq!(closing_price(true, &[0, 0, 0]), None);
    }

    #[test]
    fn one_low_reading_cannot_close_a_long() {
        let r = rules(true);
        assert_eq!(decide(&r, &reading(1, [98_000, 99_500, 99_400]), false).0, None);
        assert_eq!(decide(&r, &reading(1, [98_000, 98_900, 99_400]), false).0, Some(Reason::Level));
    }

    #[test]
    fn time_rule_closes_only_when_not_in_profit_after_fees() {
        let r = rules(true);
        assert_eq!(profit_threshold(&r), 100_070);
        assert_eq!(decide(&r, &reading(11, [100_000; 3]), false), (None, false));
        assert_eq!(decide(&r, &reading(12, [100_070; 3]), false), (Some(Reason::Time), true));
        assert_eq!(decide(&r, &reading(12, [100_071; 3]), false), (None, true));
        assert_eq!(decide(&r, &reading(13, [100_000; 3]), true), (None, true));
        assert_eq!(decide(&r, &reading(14, [100_000; 3]), false).0, Some(Reason::Time));
    }

    #[test]
    fn shorts_mirror_longs() {
        let mut r = rules(false);
        r.level_ticks = 101_000;
        assert_eq!(profit_threshold(&r), 99_930);
        assert_eq!(decide(&r, &reading(1, [101_500, 101_100, 100_000]), false).0, Some(Reason::Level));
        assert_eq!(decide(&r, &reading(12, [99_930; 3]), false).0, Some(Reason::Time));
        assert_eq!(decide(&r, &reading(12, [99_929; 3]), false), (None, true));
        assert_eq!(close_bound(false, 100_000), 100_500);
        assert_eq!(close_bound(true, 100_000), 99_500);
    }

    #[test]
    fn scheduled_close_is_due_from_its_time_and_off_at_zero() {
        let mut r = rules(true);
        assert!(!scheduled_due(&r, i64::MAX));
        r.close_at_ts = 5_000;
        assert!(!scheduled_due(&r, 4_999));
        assert!(scheduled_due(&r, 5_000));
        assert!(scheduled_due(&r, 9_000));
    }

    #[test]
    fn a_reading_is_final_when_full_or_when_its_window_has_passed() {
        let r = rules(true);
        assert!(!is_final(&r, &reading(1, [1, 0, 0]), 1_000 + 905));
        assert!(is_final(&r, &reading(1, [1, 2, 3]), 1_000 + 925));
        assert!(is_final(&r, &reading(1, [1, 0, 0]), 1_000 + 930));
        assert!(!is_final(&r, &Reading::default(), 9_999_999));
    }
}
