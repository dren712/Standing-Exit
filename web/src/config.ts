/** Working name; change it here only. */
export const NAME = "Standing Exit";
/** The fork bridge only exists on a developer machine; the hosted page never calls it. */
export const LOCAL_BRIDGE = ["localhost", "127.0.0.1"].includes(globalThis.location?.hostname ?? "");
/** Market the replay opens on; it then follows the stock chosen in Protect. */
export const DEFAULT_SYMBOL = "ORCL";
export const PERIOD_SECS = 900;
export const CANDLES_URL = "https://perp-api.phoenix.trade/v1/candles_v2";
/** Taker fee per side used in every estimate on this page. */
export const FEE_PER_SIDE = 0.00035;
/** Prices are passed to the rules as whole ten-thousandths of a dollar. */
export const TICKS_PER_USD = 10_000;
export const TIME_PERIODS = 12;
export const LOOKBACK = 12;
export const HORIZON = 96;
export const BACKUP_GAP = 0.009;
