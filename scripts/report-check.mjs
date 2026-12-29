import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {compare} from "./backup-evidence.mjs";
import {includeRow} from "../src/lib/reports/catalog.mjs";
import {splitSheets,workbook,verificationBook} from "../src/lib/reports/book.mjs";

test("stock scopes, KST date basis, inbound transfer warehouse",()=>{
  const row={"활성 여부":"활성","현재 수량":0,"실제 출고일":"2026-12-01","등록일시":"2026-12-02 12:00:00","도착 코드":"LAB"};
  assert.ok(includeRow(row,{warehouse:"LAB"}));
  assert.ok(!includeRow(row,{scope:"stock"}));
  assert.ok(includeRow(row,{scope:"active"}));
  assert.ok(!includeRow({...row,"활성 여부":"비활성"},{scope:"active"}));
  assert.ok(includeRow(row,{date:"실제 출고일",to:"2026-12-01"}));
  assert.ok(!includeRow(row,{date:"등록일시",to:"2026-12-01"}));
});
test("split above 20,000 rows never omits or repeats rows",()=>{
  const rows=Array.from({length:20001},(_,i)=>({n:i}));
  const parts=splitSheets([{key:"orders",rows}]);
  assert.equal(parts.length,2);
  assert.deepEqual(parts.flatMap(part=>part.flatMap(s=>s.rows)),rows);
  assert.equal(splitSheets([{rows:[{a:"가나다"},{a:"가나다"}]}],{maxBytes:20}).length,2);
});
test("equal count but changed hash, missing table, legacy report, real Excel",async()=>{
  const a={tables:{A:"3",B:"5"},hashes:{A:"old",B:"ok"},schemaHash:"a"};
  const b={tables:{A:"3"},hashes:{A:"new"},schemaHash:"b"};
  const report=compare("test",a,b);
  assert.equal(report.schema,"불일치");
  assert.deepEqual(report.rows.map(r=>r.result),["불일치","불일치"]);
  assert.equal(compare("legacy",{tables:b.tables},b).rows[0].result,"확인 필요");
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(await verificationBook(report));
  assert.equal(book.worksheets[1].getCell("E2").value,"불일치");
});
test("codes and user text remain strings, filtered subtotal is numeric",async()=>{
  const sheet={key:"orders",title:"주문내역",columns:["시약 코드","주문 수량","메모"],rows:[{"시약 코드":"0012","주문 수량":2,메모:"=1+1"}]};
  const b=new ExcelJS.Workbook();
  await b.xlsx.load(await workbook([sheet],{at:new Date(),environment:"QA"}));
  const ws=b.worksheets[1];
  assert.equal(ws.getCell("A2").value,"0012");
  assert.equal(ws.getCell("C2").value,"=1+1");
  assert.equal(ws.getCell("B3").value.result,2);
  assert.equal(ws.getCell("B3").formula,"SUBTOTAL(109,B2:B2)");
});
