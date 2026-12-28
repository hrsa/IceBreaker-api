import { applyKontorkaStresses } from "../src/ai/kontorka-stresses";

const ACUTE = "\u0301";

describe("applyKontorkaStresses", () => {
  it("places the mark after the stressed vowel", () => {
    expect(applyKontorkaStresses("кукиши")).toBe(`ку${ACUTE}киши`);
  });

  it("preserves the capitalization of the matched word", () => {
    expect(applyKontorkaStresses("В Конторке сегодня")).toBe(`В Конто${ACUTE}рке сегодня`);
    expect(applyKontorkaStresses("Батракан отработал")).toBe(`Батрака${ACUTE}н отработал`);
  });

  it("marks whole words only, longest match first", () => {
    expect(applyKontorkaStresses("батракана")).toBe(`батрака${ACUTE}на`);
    expect(applyKontorkaStresses("кукишами")).toBe(`ку${ACUTE}кишами`);
    expect(applyKontorkaStresses("скукиши")).toBe("скукиши");
    expect(applyKontorkaStresses("кукишка")).toBe("кукишка");
  });

  it("handles word boundaries next to punctuation", () => {
    expect(applyKontorkaStresses("кукиши, батраканы.")).toBe(`ку${ACUTE}киши, батрака${ACUTE}ны.`);
  });

  it("applies mobile stress forms", () => {
    expect(applyKontorkaStresses("бурмалду, гвоздей, слезу")).toBe(`бурмалду${ACUTE}, гвозде${ACUTE}й, слезу${ACUTE}`);
  });

  it("leaves unknown words and ё-words unchanged", () => {
    expect(applyKontorkaStresses("сегодня удалёнщик усердно")).toBe("сегодня удалёнщик усердно");
  });

  it("marks Ясень on the first vowel", () => {
    expect(applyKontorkaStresses("Ясень показал цифру")).toBe(`Я${ACUTE}сень показал цифру`);
  });
});
