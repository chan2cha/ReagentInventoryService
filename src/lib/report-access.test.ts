import {describe,expect,it} from "vitest";
import {allowedReports} from "./report-access";

describe("자료 내보내기 권한",()=>{
  it("관리자에게 모든 자료를 제공하고 조회 전용 계정은 차단한다",()=>{
    expect(allowedReports("ADMIN")).toHaveLength(12);
    expect(allowedReports("VIEWER")).toEqual([]);
  });
  it("주문담당자와 출고담당자의 전용 자료를 구분한다",()=>{
    expect(allowedReports("ORDER_MANAGER")).toContain("sets");
    expect(allowedReports("ORDER_MANAGER")).not.toContain("replacements");
    expect(allowedReports("SHIPMENT_MANAGER")).toContain("replacements");
    expect(allowedReports("SHIPMENT_MANAGER")).not.toContain("sets");
  });
});
