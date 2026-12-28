import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemQuantitySummary } from "./item-quantity-summary";

describe("ItemQuantitySummary", () => {
  it("shows four rows directly and keeps all 31 shipment lines in the detail dialog", () => {
    const lines = Array.from({ length: 31 }, (_, i) => ({ code: `LOT-${i + 1}`, quantity: 2 }));
    const render = (count: number) => renderToStaticMarkup(
      <ItemQuantitySummary items={lines.slice(0, count)} previewCount={4} shipped />
    );
    expect(render(4)).not.toContain("더보기");
    expect(render(5)).toContain("외 1건 더보기");
    const [preview, dialog] = render(31).split("<dialog");
    expect(preview).toContain("LOT-4");
    expect(preview).not.toContain("LOT-5");
    expect(preview).toContain("외 27건 더보기");
    expect(dialog).toContain("출고 품목 상세");
    expect(dialog).toContain("총 62개");
    expect(dialog.match(/<li>/g)).toHaveLength(31);
  });

  const items = [
    { code: "R-001", quantity: 2 },
    { code: "R-002", quantity: 3 },
    { code: "R-003", quantity: 4 }
  ];

  it("shows one or two items directly", () => {
    const markup = renderToStaticMarkup(
      <ItemQuantitySummary items={items.slice(0, 2)} summarizeAt={3} />
    );

    expect(markup).toContain("R-001");
    expect(markup).toContain("R-002");
    expect(markup).not.toContain("더보기");
    expect(markup).not.toContain('aria-haspopup="dialog"');
  });

  it("summarizes three or more items and provides all details in a dialog", () => {
    const markup = renderToStaticMarkup(
      <ItemQuantitySummary
        dialogSubtitle="ORD-20260729-001"
        items={items}
        summarizeAt={3}
      />
    );

    expect(markup).toContain("품목 3종");
    expect(markup).toContain("총 9개");
    expect(markup).toContain("더보기");
    expect(markup).toContain('aria-haspopup="dialog"');
    expect(markup).toContain("주문 품목 상세");
    expect(markup).toContain("ORD-20260729-001");
    expect(markup).toContain("R-001");
    expect(markup).toContain("R-002");
    expect(markup).toContain("R-003");
  });
});
