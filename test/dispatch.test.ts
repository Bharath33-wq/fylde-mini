import { describe, expect, it } from "vitest";
import { nextDispatchDate } from "../src/lib/dispatch";

const XMAS = [
  "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28",
  "2026-12-31", "2027-01-01", "2027-01-02",
];

describe("nextDispatchDate (Part 2)", () => {
  it("same day when approved on a weekday morning (winter, GMT)", () => {
    expect(nextDispatchDate(new Date("2027-01-11T09:00:00Z"))).toBe("2027-01-11");
  });
  it("next day when approved in the afternoon", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:30:00Z"))).toBe("2027-01-12");
  });
  it("Friday afternoon goes out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-15T13:00:00Z"))).toBe("2027-01-18");
  });
  it("weekend approvals go out on Monday", () => {
    expect(nextDispatchDate(new Date("2027-01-16T09:00:00Z"))).toBe("2027-01-18");
  });
  it("skips closure dates", () => {
    expect(nextDispatchDate(new Date("2026-12-22T13:00:00Z"), XMAS)).toBe("2026-12-29");
  });
  // Add your own tests below (summer time, exactly 12:00, ...).
});

describe("nextDispatchDate: the midday cut-off", () => {
  it("exactly 12:00:00 UK time is NOT before midday", () => {
    expect(nextDispatchDate(new Date("2027-01-11T12:00:00.000Z"))).toBe("2027-01-12");
  });
  it("one millisecond before 12:00 still goes the same day", () => {
    expect(nextDispatchDate(new Date("2027-01-11T11:59:59.999Z"))).toBe("2027-01-11");
  });
  it("just after midnight UK time is a morning approval", () => {
    expect(nextDispatchDate(new Date("2027-01-12T00:00:01Z"))).toBe("2027-01-12");
  });
  it("late evening goes the next working day", () => {
    expect(nextDispatchDate(new Date("2027-01-11T23:59:59Z"))).toBe("2027-01-12");
  });
});

describe("nextDispatchDate: British Summer Time (UTC+1)", () => {
  // In summer, 11:00 UTC is 12:00 in London.
  it("10:30 UTC is 11:30 BST, so same day", () => {
    expect(nextDispatchDate(new Date("2027-06-14T10:30:00Z"))).toBe("2027-06-14");
  });
  it("11:00 UTC is exactly 12:00 BST, so next day", () => {
    expect(nextDispatchDate(new Date("2027-06-14T11:00:00Z"))).toBe("2027-06-15");
  });
  it("11:30 UTC is 12:30 BST: a naive UTC check would wrongly say same day", () => {
    expect(nextDispatchDate(new Date("2027-06-14T11:30:00Z"))).toBe("2027-06-15");
  });
  it("uses the UK date, not the UTC date, just after midnight BST", () => {
    // 23:30 UTC on Tue 15 June is 00:30 BST on Wed 16 June -> morning, same day
    expect(nextDispatchDate(new Date("2027-06-15T23:30:00Z"))).toBe("2027-06-16");
  });
  it("Friday 23:30 UTC in summer is already Saturday in the UK -> Monday", () => {
    // Fri 18 June 23:30 UTC = Sat 19 June 00:30 BST
    expect(nextDispatchDate(new Date("2027-06-18T23:30:00Z"))).toBe("2027-06-21");
  });
});

describe("nextDispatchDate: clock-change weeks", () => {
  // 2027: clocks go forward Sun 28 March, back Sun 31 October.
  it("Friday before clocks go forward is still GMT", () => {
    expect(nextDispatchDate(new Date("2027-03-26T11:30:00Z"))).toBe("2027-03-26");
  });
  it("Monday after clocks go forward is BST", () => {
    expect(nextDispatchDate(new Date("2027-03-29T11:30:00Z"))).toBe("2027-03-30");
  });
  it("approval during the skipped hour on the change Sunday goes Monday", () => {
    expect(nextDispatchDate(new Date("2027-03-28T01:30:00Z"))).toBe("2027-03-29");
  });
  it("Friday before clocks go back is still BST", () => {
    expect(nextDispatchDate(new Date("2027-10-29T11:30:00Z"))).toBe("2027-11-01");
  });
  it("Monday after clocks go back is GMT again", () => {
    expect(nextDispatchDate(new Date("2027-11-01T11:30:00Z"))).toBe("2027-11-01");
  });
});

describe("nextDispatchDate: closures", () => {
  it("a closure on the approval day pushes a morning approval to the next day", () => {
    expect(nextDispatchDate(new Date("2027-05-03T08:00:00Z"), ["2027-05-03"])).toBe("2027-05-04");
  });
  it("Friday afternoon before a bank holiday Monday goes Tuesday", () => {
    expect(nextDispatchDate(new Date("2027-04-30T13:00:00Z"), ["2027-05-03"])).toBe("2027-05-04");
  });
  it("Christmas: morning of the 22nd still goes the same day", () => {
    const xmas = ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28"];
    expect(nextDispatchDate(new Date("2026-12-22T09:00:00Z"), xmas)).toBe("2026-12-22");
  });
  it("crosses the year end", () => {
    const shut = ["2026-12-31", "2027-01-01"];
    expect(nextDispatchDate(new Date("2026-12-30T15:00:00Z"), shut)).toBe("2027-01-04");
  });
  it("ignores closures that fall on weekends or have already passed", () => {
    expect(
      nextDispatchDate(new Date("2027-01-15T13:00:00Z"), ["2027-01-16", "2026-01-18"]),
    ).toBe("2027-01-18");
  });
  it("does not depend on the order of the closures list", () => {
    const a = ["2027-05-04", "2027-05-03"];
    expect(nextDispatchDate(new Date("2027-05-03T08:00:00Z"), a)).toBe("2027-05-05");
  });
});

describe("nextDispatchDate: bad input", () => {
  it("throws on an invalid date instead of returning garbage", () => {
    expect(() => nextDispatchDate(new Date("not a date"))).toThrow();
  });
  it("throws rather than looping forever if every day is closed", () => {
    const allClosed: string[] = [];
    const d = new Date(Date.UTC(2027, 0, 1));
    for (let i = 0; i < 400; i++) {
      allClosed.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    expect(() => nextDispatchDate(new Date("2027-01-04T09:00:00Z"), allClosed)).toThrow();
  });
});
