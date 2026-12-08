use pinocchio::program_error::ProgramError;

/// Why the program said no. The number is the custom error code on-chain.
#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// An account that should belong to Phoenix does not.
    NotPhoenix = 100,
    /// The order book passed is not the plan's market.
    WrongMarket = 101,
    /// Phoenix's price is too old to act on.
    StalePrice = 102,
    /// The signer does not own this Phoenix trader account.
    NotOwner = 103,
    /// There is no open position to attach a plan to.
    NoPosition = 104,
    /// The plan's settings are not allowed.
    BadSettings = 105,
    /// The plan is not running (already closed).
    NotActive = 106,
    /// Not inside the 30 seconds after a period ends.
    NotReadingTime = 107,
    /// This 10-second slice already has its price.
    AlreadyRead = 108,
    /// No rule has been met.
    RuleNotMet = 109,
    SwapNotLocked = 110,
    /// The account is not a market of World's prediction-market program and authority.
    NotWorld = 111,
}

impl From<Refusal> for ProgramError {
    fn from(r: Refusal) -> Self {
        ProgramError::Custom(r as u32)
    }
}
