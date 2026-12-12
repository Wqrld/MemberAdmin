import { describe, expect, it } from "vitest"
import {
  centsToInput,
  parseAmountToCents,
} from "../src/features/expenses/lib/money"
import { parseReceiptText } from "../src/features/expenses/lib/parse-receipt"

// Picked up by the root vitest config (`apps/*/tests/**/*.test.ts`): `npm test` at the repo root.
const today = "2026-12-10"
const parse = (text: string) => parseReceiptText(text, { today })

describe("parseReceiptText: supermarket receipts", () => {
  it("reads an Albert Heijn style receipt", () => {
    const text = `
      Albert Heijn 1234
      Oudegracht 12 Utrecht
      AANTAL OMSCHRIJVING        PRIJS  BEDRAG
      2 HALFVOLLE MELK            1,19    2,38
        BANANEN                           1,89
        BONUS CHIPS                      -0,50
      SUBTOTAAL                           3,77
      BONUSKAART              xx1234
      TOTAAL                              3,77
      PINNEN                              3,77
      BTW      OVER      EUR
      9%       3,46      0,31
      Datum: 03-12-2026  14:32
    `
    expect(parse(text)).toEqual({ amountCents: 377, spentOn: "2026-12-03" })
  })

  it("prefers the total over a larger subtotal or tendered cash, and ignores change", () => {
    const text = `
      JUMBO Utrecht
      Subtotaal 23,10
      Korting -3,10
      Totaal 20,00
      Contant 50,00
      Wisselgeld 30,00
      08/12/2026 18:05
    `
    expect(parse(text)).toEqual({ amountCents: 2000, spentOn: "2026-12-08" })
  })

  it("finds the value printed on the line under TOTAAL", () => {
    const text = `ACTION\nSchaar 2,49\nTape 1,29\nTOTAAL\n€ 3,78\n07.12.26 11:02`
    expect(parse(text)).toEqual({ amountCents: 378, spentOn: "2026-12-07" })
  })

  it("repairs OCR slips inside numbers", () => {
    const text = `HEMA\nTOTAAL 12,5O\nPIN l2,50\n1 dec 2026`
    expect(parse(text)).toEqual({ amountCents: 1250, spentOn: "2026-12-01" })
  })

  it("falls back to the payment line when there is no total label", () => {
    const text = `Bakkerij De Korenschoof\nKrentenbollen 6x 4,20\nAppeltaart 12,95\nMaestro 17,15\n09-12-2026`
    expect(parse(text).amountCents).toBe(1715)
  })

  it("falls back to the largest amount, ignoring time-like numbers on the date line", () => {
    const text = `Kiosk\nKoffie 2,80\nTosti 4,50\n09-12-2026 14.32 uur`
    expect(parse(text)).toEqual({ amountCents: 450, spentOn: "2026-12-09" })
  })
})

describe("parseReceiptText: card slips, web shops and English receipts", () => {
  it("reads a pin terminal slip", () => {
    const text = `
      Klantticket
      Terminal  12345678
      Datum     05/12/2026
      Tijd      16:44
      Kaart     Maestro
      Bedrag:   EUR 45,60
      Akkoord
    `
    expect(parse(text)).toEqual({ amountCents: 4560, spentOn: "2026-12-05" })
  })

  it("reads a web-shop invoice PDF with thousands separators and VAT lines", () => {
    const text = `
      Factuur 2026-118273
      Factuurdatum: 2 december 2026
      Besteldatum: 28 november 2026
      Beamer 1x € 1.049,00
      Verzendkosten € 0,00
      Subtotaal excl. btw € 1.033,06
      Btw 21% € 216,94
      Totaal incl. btw € 1.250,00
      Te betalen € 1.250,00
    `
    expect(parse(text)).toEqual({ amountCents: 125000, spentOn: "2026-12-02" })
  })

  it("reads an English receipt with dot decimals and month names", () => {
    const text = `
      TESCO EXPRESS
      Sandwich        3.25
      Water           1.10
      SUBTOTAL        4.35
      VAT 20%         0.73
      TOTAL           4.35
      VISA DEBIT      4.35
      Dec 4, 2026 12:01
    `
    expect(parse(text)).toEqual({ amountCents: 435, spentOn: "2026-12-04" })
  })

  it("understands 1,234.56 and ISO dates", () => {
    expect(parse(`Grand total EUR 1,234.56\nDate: 2026-11-30`)).toEqual({
      amountCents: 123456,
      spentOn: "2026-11-30",
    })
  })

  it("does not take the VAT total or 'total excl.' for the total", () => {
    const text = `Totaal excl. BTW 82,64\nTotaal BTW 17,36\nTotaal 100,00`
    expect(parse(text).amountCents).toBe(10000)
  })

  it("does not take a percentage or a weight for an amount", () => {
    expect(parse(`Kaas 0,456 kg\nBTW 21,00%`).amountCents).toBeNull()
  })
})

describe("parseReceiptText: dates", () => {
  it("never returns a date in the future", () => {
    const text = `Datum 11-12-2026\nRetour mogelijk tot 09-01-2027\nTotaal 5,00`
    expect(parse(text).spentOn).toBeNull()
  })

  it("prefers the labelled date over a later unlabelled one", () => {
    const text = `Aankoopdatum: 01-12-2026\nGeprint 08-12-2026\nTotaal 5,00`
    expect(parse(text).spentOn).toBe("2026-12-01")
  })

  it("uses the most recent valid date when none is labelled, skipping return-by dates", () => {
    const text = `Lid sinds 14-02-2019\n06-12-2026\nRuilen tot 05-01-2027\nTotaal 9,99`
    expect(parse(text).spentOn).toBe("2026-12-06")
  })

  it("rejects impossible dates and falls back to month-first only when day-first is impossible", () => {
    expect(parse(`31-02-2026`).spentOn).toBeNull()
    expect(parse(`11/25/2026`).spentOn).toBe("2026-11-25")
    expect(parse(`03/11/2026`).spentOn).toBe("2026-11-03")
  })

  it("accepts a Date for today", () => {
    expect(
      parseReceiptText(`10-12-2026`, { today: new Date(2026, 11, 10, 9) })
        .spentOn
    ).toBe("2026-12-10")
  })

  it("reads Dutch month abbreviations like mrt and mei", () => {
    expect(parse(`12 mrt 2026`).spentOn).toBe("2026-03-12")
    expect(parse(`3-mei-26`).spentOn).toBe("2026-05-03")
  })
})

describe("parseReceiptText: nothing useful", () => {
  it("answers null for empty or unreadable text", () => {
    expect(parse("")).toEqual({ amountCents: null, spentOn: null })
    expect(parse("~~ ?? lorem ipsum ##")).toEqual({
      amountCents: null,
      spentOn: null,
    })
  })

  it("ignores refunds and amounts above the claim limit", () => {
    expect(parse(`Totaal -12,50`).amountCents).toBeNull()
    expect(parse(`Totaal 250.000,00`).amountCents).toBeNull()
  })
})

describe("parseAmountToCents", () => {
  it.each([
    ["12,50", 1250],
    ["12,5", 1250],
    ["12", 1200],
    ["12.50", 1250],
    ["€ 7,95", 795],
    ["1.250", 125000],
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["0,01", 1],
    [" 3 ,40 ", 340],
  ])("%s → %i", (input, cents) => {
    expect(parseAmountToCents(input)).toBe(cents)
  })

  it.each(["", "abc", "12,345", "1,2,3", "12.3.4", "-5", "1.23,45"])(
    "rejects %j",
    (input) => {
      expect(parseAmountToCents(input)).toBeNull()
    }
  )

  it("formats cents back for the input", () => {
    expect(centsToInput(1250)).toBe("12,50")
    expect(centsToInput(5, ".")).toBe("0.05")
  })
})
