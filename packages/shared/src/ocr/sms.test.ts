import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractAvailableBalance } from "./interpret";
import { isJunkForAutoImport } from "./quality";
import { normalizeSmsText } from "./shared";
import {
  classifySmsMessages,
  dedupeParsedExpenses,
  isPaymentSms,
  isSoftDuplicatePayment,
  parseSmsMessage,
  parseSmsMessages,
  paymentDedupeKeys,
} from "./sms";

const HDFC = `HDFC Bank: Rs.450.00 debited from A/c **1234 on 17-07-26 to VPA swiggy@ybl. UPI Ref 417612345678. Not you? Call 18002586161`;

const SBI = `SBI: Rs 1250.50 debited from A/c XX1234 on 17Jul26 for UPI/Uber India/417698765432. Avl Bal Rs 10,000.00`;

const ICICI = `ICICI Bank Acct XX5678 debited for Rs 1,200.00 on 17-Jul-26; UPI:merchant@icici. UPI:417612345679. Call 18001080 if not you.`;

const PHONEPE = `PhonePe: Paid Rs.450 to Swiggy. UPI Ref 417612345680. Debited from HDFC Bank XX1234`;

const GPAY = `Google Pay: You paid ₹99.00 to Ravi Kumar. UPI transaction ID 123456789012 on 17 Jul 2026, 10:00 am`;

const CREDIT = `Your A/c XX1234 is credited for Rs.500.00 on 17-07-2026 from VPA friend@oksbi (UPI Ref No 417612345681)`;

const OTP = `Your OTP for login is 482910. Do not share with anyone. Valid for 5 minutes.`;

// Reported Union Bank of India messages (verbatim) that use the compact
// "Rs:<amount>" colon form the importer currently drops.
const UNION1 =
  "Union Bank of India A/c *0008 Debited Rs:25.00 on 20-07-2026 15:46:17 by Mob Bk ref no 289917195718, Fvg: MS K  SA Avl Bal Rs:999.00. Not you?Call 18002333/SMS BLOCK 0008 to 8879365472";
const UNION2 =
  "Union Bank of India A/c *0008 Debited Rs:2.00 on 21-07-2026 21:42:34 by Mob Bk ref no 620230268587, Fvg: AWS Indi Avl Bal Rs:712.00. Not you?Call 18002333/SMS BLOCK 0008 to 8879365472";

// SBI "Dear UPI user" template — amount has no ₹/Rs prefix.
const SBI_DEAR_UPI =
  "Dear UPI user A/C X5714 debited by 45.00 on date 27Jul26 trf to Jarupulla Pakira Refno 064099935518 If not u? call-1800111109 for other services-18001234-SBI";

// Compact Dr/Cr (Yes Bank / Kotak style) — previously missed: no "debited" word.
const YES_DR =
  "YBL: A/c X1234 INR 250.00 Dr at SWIGGY on 01-09-26 10:15:00. Avl Bal INR 5,000.00";

// Amount then currency — isPaymentSms required ₹/Rs *before* the number.
const AMOUNT_THEN_INR =
  "Your A/c XX1234 is debited 500.00 INR on 01-09-26 to VPA tea@ybl. UPI Ref 417612345699";

// Hindi debit — verbs/currency never reached the detector.
const HINDI_DEBIT =
  "आपके खाते से 150 रुपये डेबिट किए गए। UPI Ref 417612345700. Avl Bal 2,000.00 रुपये";

// Glued bank footer + Debited(TRF)
const DEBITED_TRF =
  "A/c XX1234 Debited(TRF) Rs.150.00 on 01-09-26 to JOHN DOE. Avl BalRs875.00";

// Credit-card SMS with "Do not share OTP" footer (OTP_RE used to kill these).
const CARD_OTP_FOOTER =
  "Thank you for using your HDFC Bank Credit Card ending 1234 for Rs.2,500.00 at AMAZON on 01-09-26. Do not share OTP/CVV/PIN with anyone.";

const PURE_OTP_TXN =
  "HDFC Bank: 482910 is the OTP for txn of Rs.5000 at AMAZON. Do not share OTP.";

describe("isPaymentSms", () => {
  it("accepts bank debit SMS", () => {
    assert.equal(isPaymentSms(HDFC, "VM-HDFCBK"), true);
  });

  it("accepts SBI Dear UPI user SMS without currency symbol", () => {
    assert.equal(isPaymentSms(SBI_DEAR_UPI, "VK-SBIUPI"), true);
    // Even with a non-bank-looking emulator sender
    assert.equal(isPaymentSms(SBI_DEAR_UPI, "(650) 555-1212"), true);
  });

  it("accepts card spend SMS", () => {
    assert.equal(
      isPaymentSms(
        "INR 2,499.00 spent on AXIS Bank Card ending 1234 at FLIPKART on 17-07-26. Avl Limit INR 50,000.00",
        "AX-AXISBK",
      ),
      true,
    );
  });

  it("accepts ATM withdrawal SMS", () => {
    assert.equal(
      isPaymentSms(
        "Rs 5,000.00 withdrawn from HDFC Bank ATM at MG Road on 17-07-26. Avl Bal Rs 22,340.00",
        "VM-HDFCBK",
      ),
      true,
    );
  });

  it("accepts UPI autopay / mandate SMS", () => {
    assert.equal(
      isPaymentSms(
        "Rs 199.00 debited via UPI AutoPay mandate to Netflix from Kotak A/c XX9988 on 17/07/2026. Ref 417600011122",
        "VM-KOTAK",
      ),
      true,
    );
  });

  it("rejects OTP SMS", () => {
    assert.equal(isPaymentSms(OTP, "VM-HDFCBK"), false);
  });

  it("rejects promotional SMS with no transaction", () => {
    assert.equal(
      isPaymentSms(
        "Get FLAT 50% OFF up to Rs 200 on your next order! Use code SAVE50. Limited period offer, hurry!",
        "VM-PROMOS",
      ),
      false,
    );
  });

  it("accepts Yes Bank compact Dr SMS", () => {
    assert.equal(isPaymentSms(YES_DR, "VM-YESBNK"), true);
    assert.equal(isPaymentSms(YES_DR), true);
  });

  it("accepts amount-then-INR debit", () => {
    assert.equal(isPaymentSms(AMOUNT_THEN_INR, "VM-HDFCBK"), true);
  });

  it("accepts Hindi debit SMS", () => {
    assert.equal(isPaymentSms(HINDI_DEBIT, "VM-HDFCBK"), true);
  });

  it("accepts Debited(TRF) with glued Avl BalRs", () => {
    assert.equal(isPaymentSms(DEBITED_TRF, "VM-HDFCBK"), true);
  });

  it("accepts card spend that only says Do not share OTP in the footer", () => {
    assert.equal(isPaymentSms(CARD_OTP_FOOTER, "VM-HDFCBK"), true);
  });

  it("still rejects an OTP that is for a transaction", () => {
    assert.equal(isPaymentSms(PURE_OTP_TXN, "VM-HDFCBK"), false);
  });
});

describe("normalizeSmsText", () => {
  it("turns compact Dr/Cr into debited/credited", () => {
    assert.match(normalizeSmsText(YES_DR), /debited/i);
    assert.match(
      normalizeSmsText("A/c XX credited INR 500.00 Cr from JOHN"),
      /credited/i,
    );
  });

  it("moves trailing INR in front of the amount", () => {
    assert.match(normalizeSmsText(AMOUNT_THEN_INR), /Rs 500\.00/i);
  });

  it("unwraps Debited(TRF) and splits Avl BalRs", () => {
    const n = normalizeSmsText(DEBITED_TRF);
    assert.match(n, /Debited /i);
    assert.doesNotMatch(n, /BalRs/i);
  });
});

describe("parseSmsMessage", () => {
  it("parses HDFC UPI debit", () => {
    const r = parseSmsMessage({ body: HDFC, address: "VM-HDFCBK" });
    assert.equal(r.source, "sms");
    assert.equal(r.amount, "450.00");
    assert.equal(r.direction, "debit");
    assert.match(r.merchant ?? "", /swiggy/i);
    assert.equal(r.upiRef, "417612345678");
    assert.ok(r.paidAt);
    assert.ok(r.confidence >= 0.6);
  });

  it("parses SBI UPI path merchant", () => {
    const r = parseSmsMessage({ body: SBI, address: "VK-SBIINB" });
    assert.equal(r.amount, "1250.50");
    assert.match(r.merchant ?? "", /Uber/i);
    assert.ok(r.upiRef);
    assert.equal(r.availableBalance, "10000.00");
  });

  it("parses SBI Dear UPI user (no ₹/Rs, bare amount, trf to, Refno)", () => {
    const r = parseSmsMessage({
      body: SBI_DEAR_UPI,
      address: "VK-SBIUPI",
      dateMs: Date.UTC(2026, 6, 27, 10, 13, 0),
    });
    assert.equal(r.amount, "45.00");
    assert.equal(r.direction, "debit");
    assert.match(r.merchant ?? "", /Jarupulla/i);
    assert.equal(r.upiRef, "064099935518");
    assert.ok(r.paidAt?.startsWith("2026-07-27"));
    assert.ok((r.confidence ?? 0) >= 0.5);
    assert.equal(isJunkForAutoImport(r), false);
  });

  it("extracts available balance from bank SMS", () => {
    const r = parseSmsMessage({ body: SBI, address: "VK-SBIINB" });
    assert.equal(r.availableBalance, "10000.00");
  });

  it("parses ICICI debit", () => {
    const r = parseSmsMessage({ body: ICICI });
    assert.equal(r.amount, "1200.00");
    assert.equal(r.direction, "debit");
    assert.ok(r.confidence >= 0.5);
  });

  it("detects PhonePe source", () => {
    const r = parseSmsMessage({ body: PHONEPE, address: "VK-PhonePe" });
    assert.equal(r.source, "phonepe");
    assert.equal(r.amount, "450.00");
    assert.match(r.merchant ?? "", /Swiggy/i);
  });

  it("detects GPay source and amount", () => {
    const r = parseSmsMessage({ body: GPAY });
    assert.equal(r.source, "gpay");
    assert.equal(r.amount, "99.00");
    assert.match(r.merchant ?? "", /Ravi/i);
  });

  it("detects credit direction", () => {
    const r = parseSmsMessage({ body: CREDIT });
    assert.equal(r.direction, "credit");
    assert.equal(r.amount, "500.00");
  });

  it("uses SMS dateMs when body has no date", () => {
    const body = `Rs.100.00 debited to VPA tea@ybl UPI Ref 999888777666`;
    const ms = Date.UTC(2026, 6, 18, 12, 0, 0);
    const r = parseSmsMessage({ body, dateMs: ms });
    assert.equal(r.amount, "100.00");
    assert.ok(r.paidAt?.startsWith("2026-07-18"));
  });

  it("parses Yes Bank compact Dr (amount, merchant, balance)", () => {
    const r = parseSmsMessage({ body: YES_DR, address: "VM-YESBNK" });
    assert.equal(r.amount, "250.00");
    assert.equal(r.direction, "debit");
    assert.match(r.merchant ?? "", /swiggy/i);
    assert.equal(r.availableBalance, "5000.00");
    assert.equal(isJunkForAutoImport(r), false);
  });

  it("parses amount-then-INR debit", () => {
    const r = parseSmsMessage({ body: AMOUNT_THEN_INR });
    assert.equal(r.amount, "500.00");
    assert.equal(r.direction, "debit");
    assert.equal(r.upiRef, "417612345699");
  });

  it("parses Hindi debit SMS", () => {
    const r = parseSmsMessage({ body: HINDI_DEBIT });
    assert.equal(r.amount, "150.00");
    assert.equal(r.direction, "debit");
    assert.equal(r.upiRef, "417612345700");
  });

  it("parses Debited(TRF) and glued Avl BalRs", () => {
    const r = parseSmsMessage({ body: DEBITED_TRF });
    assert.equal(r.amount, "150.00");
    assert.equal(r.availableBalance, "875.00");
    assert.match(r.merchant ?? "", /JOHN/i);
  });

  it("parses card SMS with OTP footer (not treated as OTP)", () => {
    const r = parseSmsMessage({
      body: CARD_OTP_FOOTER,
      address: "VM-HDFCBK",
    });
    assert.equal(r.amount, "2500.00");
    assert.equal(r.direction, "debit");
    assert.match(r.merchant ?? "", /amazon/i);
    assert.ok((r.confidence ?? 0) >= 0.5);
    assert.equal(isJunkForAutoImport(r), false);
  });
});

describe("parseSmsMessages", () => {
  it("filters OTP and returns payment rows", () => {
    const list = parseSmsMessages([
      { body: OTP, address: "VM-BANK", dateMs: 3 },
      { body: HDFC, address: "VM-HDFCBK", dateMs: 2 },
      { body: SBI, address: "VK-SBI", dateMs: 1 },
    ]);
    assert.equal(list.length, 2);
    assert.equal(list[0].amount, "450.00");
  });

  it("dedupes by UPI ref", () => {
    const list = parseSmsMessages([
      { body: HDFC, dateMs: 2 },
      { body: HDFC, dateMs: 1 },
    ]);
    assert.equal(list.length, 1);
  });
});

// Bug-condition exploration: currency tokens separated from the amount by a
// colon (e.g. "Rs:25.00"). These are EXPECTED TO FAIL on the current, unfixed
// parser — the failure reproduces and proves the reported bug.
describe("colon-separated currency amounts (Rs:25.00) — bug reproduction", () => {
  const CURRENCIES = ["₹", "Rs", "Rs.", "INR"];
  const SEPARATORS = ["", " ", ":", ": "];
  const AMOUNTS = ["25.00", "2.00", "1,250.50"];
  // Amounts already carry 2 decimals; normalization only strips grouping commas
  // ("1,250.50" -> "1250.50") to match what the interpreter emits.
  const normalize = (amt: string): string => amt.replace(/,/g, "");

  it("detects and extracts the amount across currency/separator/amount combos", () => {
    const failures: string[] = [];
    for (const cur of CURRENCIES) {
      for (const sep of SEPARATORS) {
        // Keep tokens well-formed: only "₹" glues directly to the number, so
        // skip the empty separator for the multi-char textual tokens.
        if (sep === "" && cur !== "₹") continue;
        for (const amt of AMOUNTS) {
          const body = `ICICI A/c XX debited ${cur}${sep}${amt} ref 417600011122`;
          const expected = normalize(amt);
          const detected = isPaymentSms(body);
          const parsedAmount = parseSmsMessage({ body }).amount;
          if (detected !== true || parsedAmount !== expected) {
            failures.push(
              `cur=${JSON.stringify(cur)} sep=${JSON.stringify(sep)} amt=${JSON.stringify(amt)} -> ` +
                `isPaymentSms=${detected}, amount=${JSON.stringify(parsedAmount)} (expected ${JSON.stringify(expected)})`,
            );
          }
        }
      }
    }
    assert.equal(
      failures.length,
      0,
      `colon/separator combos not handled:\n${failures.join("\n")}`,
    );
  });
});

describe("Union Bank of India colon-format messages", () => {
  it("recognizes both reported messages as payments", () => {
    assert.equal(isPaymentSms(UNION1), true);
    assert.equal(isPaymentSms(UNION2), true);
  });

  it("parses UNION1 (Rs:25.00) fields", () => {
    const r = parseSmsMessage({ body: UNION1 });
    assert.equal(r.amount, "25.00");
    assert.equal(r.direction, "debit");
    assert.equal(r.availableBalance, "999.00");
    assert.equal(r.upiRef, "289917195718");
    assert.ok(r.paidAt?.startsWith("2026-07-20"), `paidAt ${r.paidAt}`);
  });

  it("parses UNION2 (Rs:2.00) fields", () => {
    const r = parseSmsMessage({ body: UNION2 });
    assert.equal(r.amount, "2.00");
    assert.equal(r.availableBalance, "712.00");
    assert.equal(r.upiRef, "620230268587");
  });

  it("captures the Fvg beneficiary as merchant (trimming account-type code)", () => {
    // UNION1: "Fvg: MS K  SA Avl Bal ..." → beneficiary "MS K" (trailing "SA" trimmed).
    assert.match(parseSmsMessage({ body: UNION1 }).merchant ?? "", /MS K/);
    // UNION2: "Fvg: AWS Indi Avl Bal ..." → beneficiary "AWS Indi" (no code to trim).
    assert.match(parseSmsMessage({ body: UNION2 }).merchant ?? "", /AWS Indi/);
  });

  it("retains both messages through parseSmsMessages", () => {
    const list = parseSmsMessages([{ body: UNION1 }, { body: UNION2 }]);
    assert.equal(list.length, 2);
  });
});

// End-to-end import-quality gate: parsing correctly is not enough — the two
// reported messages must also clear the unattended auto-import threshold
// (confidence >= MIN_AUTO_IMPORT_CONFIDENCE = 0.55) and not be treated as junk.
describe("Union Bank colon-format messages — import eligibility", () => {
  it("UNION1 clears the auto-import confidence threshold and is not junk", () => {
    const r = parseSmsMessage({ body: UNION1 });
    assert.ok(
      r.confidence >= 0.55,
      `UNION1 confidence ${r.confidence} should be >= 0.55`,
    );
    assert.equal(isJunkForAutoImport(r), false);
  });

  it("UNION2 clears the auto-import confidence threshold and is not junk", () => {
    const r = parseSmsMessage({ body: UNION2 });
    assert.ok(
      r.confidence >= 0.55,
      `UNION2 confidence ${r.confidence} should be >= 0.55`,
    );
    assert.equal(isJunkForAutoImport(r), false);
  });
});

describe("extractAvailableBalance — bank footers", () => {
  it("reads Avl Bal Rs: colon form", () => {
    assert.equal(extractAvailableBalance(UNION1), "999.00");
  });

  it("reads Current Bal and Balance is forms", () => {
    assert.equal(
      extractAvailableBalance("Txn ok. Current Bal Rs 12,345.50. Thank you"),
      "12345.50",
    );
    assert.equal(
      extractAvailableBalance("Payment done. Balance is Rs. 800.00"),
      "800.00",
    );
  });
});

describe("dedupe — distinct vs missing UPI refs", () => {
  const base = {
    ...parseSmsMessage({ body: HDFC }),
    amount: "450.00",
    merchant: "Swiggy",
    direction: "debit" as const,
  };

  it("keeps two payments with different UPI refs", () => {
    const a = {
      ...base,
      paidAt: "2026-07-17T10:00:00.000Z",
      upiRef: "111111111111",
    };
    const b = {
      ...base,
      paidAt: "2026-07-17T10:01:00.000Z",
      upiRef: "222222222222",
    };
    assert.equal(isSoftDuplicatePayment(a, b), false);
    assert.deepEqual(
      paymentDedupeKeys(a).filter((k) => paymentDedupeKeys(b).includes(k)),
      [],
    );
    const { unique, duplicates } = dedupeParsedExpenses([a, b]);
    assert.equal(unique.length, 2);
    assert.equal(duplicates.length, 0);
  });

  it("still collapses when one ref is missing", () => {
    const a = {
      ...base,
      paidAt: "2026-07-17T10:00:00.000Z",
      upiRef: "111111111111",
    };
    const b = { ...base, paidAt: "2026-07-17T10:01:00.000Z", upiRef: null };
    assert.equal(isSoftDuplicatePayment(a, b), true);
    assert.equal(dedupeParsedExpenses([a, b]).unique.length, 1);
  });

  it("still collapses when both refs are missing", () => {
    const a = { ...base, paidAt: "2026-07-17T10:00:00.000Z", upiRef: null };
    const b = { ...base, paidAt: "2026-07-17T10:01:00.000Z", upiRef: null };
    assert.equal(isSoftDuplicatePayment(a, b), true);
  });
});

describe("dedupe — UPI twin SMS", () => {
  it("collapses PhonePe + bank with same amount and close timestamps", () => {
    const bank = {
      ...parseSmsMessage({ body: HDFC }),
      amount: "450.00",
      direction: "debit" as const,
      paidAt: "2026-07-17T10:00:00.000Z",
      upiRef: "417612345678",
      availableBalance: "9000.00",
    };
    const app = {
      ...parseSmsMessage({
        body: "PhonePe: Paid Rs.450.00 to Swiggy. UPI Ref 417612345678. Debited from HDFC",
      }),
      amount: "450.00",
      direction: "debit" as const,
      paidAt: "2026-07-17T10:01:30.000Z",
      upiRef: "417612345678",
      availableBalance: null,
    };
    assert.equal(isSoftDuplicatePayment(bank, app), true);
    const { unique, duplicates } = dedupeParsedExpenses([bank, app]);
    assert.equal(unique.length, 1);
    assert.equal(duplicates.length, 1);
    assert.equal(unique[0].amount, "450.00");
    // Prefer bank side when it carries available balance
    assert.equal(unique[0].availableBalance, "9000.00");
  });

  it("dedupes identical UPI refs", () => {
    const a = parseSmsMessage({ body: HDFC });
    const b = parseSmsMessage({ body: HDFC });
    const { unique } = dedupeParsedExpenses([a, b]);
    assert.equal(unique.length, 1);
  });
});

describe("classifySmsMessages", () => {
  it("reports stats and marks OTP as not_payment", () => {
    const result = classifySmsMessages([
      { body: HDFC, address: "VM-HDFCBK", dateMs: 1 },
      { body: OTP, address: "VM-HDFCBK", dateMs: 2 },
      { body: SBI, address: "VM-SBIINB", dateMs: 3 },
    ]);
    assert.equal(result.stats.scanned, 3);
    assert.ok(result.stats.paymentLike >= 2);
    assert.ok(result.stats.importable >= 2);
    assert.equal(result.stats.byReason.not_payment, 1);
    assert.ok(result.importable.every((r) => r.outcome === "importable"));
    assert.ok(
      result.skippedPaymentLike.every((r) => r.reason !== "not_payment"),
    );
  });

  it("marks soft-duplicate bank+app pair once as importable", () => {
    // Bodies without embedded dates so dateMs drives paidAt into the same window
    const result = classifySmsMessages([
      {
        body: `HDFC Bank: Rs.450.00 debited from A/c **1234 to VPA swiggy@ybl. UPI Ref 417612345678. Avl Bal Rs 9,000.00`,
        address: "VM-HDFCBK",
        dateMs: Date.parse("2026-07-17T10:00:00.000Z"),
      },
      {
        body: "PhonePe: Paid Rs.450.00 to Swiggy. UPI Ref 417612345678. Debited from HDFC Bank XX1234",
        address: "AD-PHONPE",
        dateMs: Date.parse("2026-07-17T10:02:00.000Z"),
      },
    ]);
    assert.equal(result.stats.importable, 1);
    assert.equal(result.stats.byReason.duplicate, 1);
  });
});
