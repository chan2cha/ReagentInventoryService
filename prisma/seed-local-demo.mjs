import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createServer } from "vite";

// Run from the project root: node --env-file=.env prisma/seed-local-demo.mjs
const target = process.env.DIRECT_URL;
for (const url of [target, process.env.DATABASE_URL]) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("Local development DB URL is required."); }
  if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55432" || parsed.pathname !== "/reagent_inventory_local" || (parsed.searchParams.get("schema") || "public") !== "public") {
    throw new Error("This demo seed is only for reagent_inventory_local on port 55432.");
  }
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: target }) });
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: "custom" });

try {
  const { koreaDateKey, addDateOnlyDays } = await vite.ssrLoadModule("/src/lib/date.ts");
  const { registerReceiving } = await vite.ssrLoadModule("/src/services/receiving-service.ts");
  const { createOrderValue } = await vite.ssrLoadModule("/src/services/order-create-service.ts");
  const { processShipment, reverseShipment } = await vite.ssrLoadModule("/src/services/shipment-service.ts");
  const { confirmReplacement, completeReplacement } = await vite.ssrLoadModule("/src/services/replacement-service.ts");
  const { adjustLotStockValue } = await vite.ssrLoadModule("/src/services/stock-service.ts");
  const { transferWarehouseStock } = await vite.ssrLoadModule("/src/services/warehouse-transfer-service.ts");

  const now = new Date();
  const today = koreaDateKey(now);
  const date = (offset) => addDateOnlyDays(today, offset);
  const day = (offset) => date(offset).toISOString().slice(0, 10);
  const stamp = (offset, hour = 10) => {
    const value = new Date(`${day(offset)}T${String(hour).padStart(2, "0")}:00:00+09:00`);
    return value > now && offset === 0 ? now : value;
  };

  const report = await prisma.$transaction(async (tx) => {
    if (await tx.allergen.findUnique({ where: { code: "QA-DEMO-D1" }, select: { id: true } })) {
      throw new Error("Demo records already exist. Existing test data has been preserved.");
    }
    const admin = await tx.user.findFirstOrThrow({ where: { role: "ADMIN", isActive: true }, select: { id: true } });
    const actorId = admin.id;
    // All demo operations share one serializable transaction so a failed case leaves no partial fixture set.
    const seedDb = { $transaction: (operation) => operation(tx) };
    const warehouseDefinitions = [
      ["QA_COLD_A", "냉장 A"], ["QA_COLD_B", "냉장 B"], ["QA_COLD_C", "냉장 C"],
      ["QA_ROOM_A", "상온 A"], ["QA_ROOM_B", "상온 B"], ["QA_LAB", "검사실"],
      ["QA_SEOUL", "서울 물류"], ["QA_BUSAN", "부산 물류"], ["QA_DAEJEON", "대전 물류"],
      ["QA_GWANGJU", "광주 물류"], ["QA_JEJU", "제주 물류"], ["QA_DISPATCH", "긴급 출고"]
    ];
    await tx.warehouse.createMany({ data: warehouseDefinitions.map(([code, name]) => ({ code, name: `[테스트] ${name}` })) });

    const allergens = new Map();
    for (const [code, name, category] of [
      ["D1", "집먼지진드기 D1", "흡입성"], ["D2", "집먼지진드기 D2", "흡입성"],
      ["EGG", "난백", "식품성"], ["MILK", "우유", "식품성"], ["LOW", "재고부족 시약", "식품성"],
      ["EMPTY", "품절 시약", "흡입성"], ["EXP", "유통기한 검증 시약", "흡입성"],
      ["RET", "교환 대상 시약", "식품성"], ["ADJ", "이동·조정 시약", "흡입성"]
    ]) {
      const allergen = await tx.allergen.create({ data: { code: `QA-DEMO-${code}`, name: `[테스트] ${name}`, category } });
      allergens.set(code, allergen.id);
    }

    const clients = [];
    for (const [name, region, manager, department, memo] of [
      ["서울 검사센터", "서울", "테스트 담당 A", "진단검사의학과", "평일 오전 납품"],
      ["부산 알레르기센터", "부산", "테스트 담당 B", "알레르기내과", "냉장 배송"],
      ["대전 종합병원", "대전", "테스트 담당 C", "검사실", "수령 전 연락"],
      ["광주 검진센터", "광주", "테스트 담당 D", "검진실", "오후 납품"],
      ["제주 진단센터", "제주", "테스트 담당 E", "검사실", "운송 일정 확인"]
    ]) {
      clients.push(await tx.client.create({ data: {
        name: `[테스트] ${name}`, region, managerName: manager, deliveryDepartment: department, memo
      } }));
    }

    const lots = new Map();
    async function receive(code, lot, warehouse, quantity, received, expiration, origin = "MANUAL") {
      const record = await registerReceiving(tx, {
        actorId, allergenId: allergens.get(code), lotNo: `QA-${lot}`, warehouse,
        quantity, receivedDate: date(received), expirationDate: date(expiration), origin,
        memo: "[테스트] 시나리오 검증용 입고"
      });
      lots.set(lot, record.reagentLotId);
      const at = stamp(received, 9);
      await tx.receiving.update({ where: { id: record.id }, data: { createdAt: at } });
      await tx.stockMovement.updateMany({ where: { refId: record.id }, data: { createdAt: at } });
      await tx.auditLog.create({ data: {
        action: "RECEIVING_CREATE", entityType: "RECEIVING", entityId: record.id,
        description: `[테스트] QA-${lot} ${quantity}개 입고`, actorId, createdAt: at
      } });
    }

    for (const [index, [warehouse]] of warehouseDefinitions.entries()) {
      await receive("D1", "D1-MAIN", warehouse, 6 + index, -30, 240, index % 2 ? "IMPORT" : "MANUAL");
    }
    await receive("D1", "D1-MAIN", "QA_COLD_A", 4, -3, 240);
    await receive("D1", "D1-FEFO", "QA_COLD_A", 5, -22, 20);
    await receive("D1", "D1-LATER", "QA_COLD_A", 15, -14, 410);
    await receive("D2", "D2-MAIN", "QA_ROOM_A", 8, -20, 250);
    await receive("D2", "D2-MAIN", "QA_ROOM_B", 8, -12, 250);
    await receive("EGG", "EGG-MAIN", "QA_COLD_B", 18, -24, 270);
    await receive("EGG", "EGG-MAIN", "QA_COLD_C", 12, -15, 270);
    await receive("MILK", "MILK-MAIN", "QA_LAB", 12, -20, 290);
    await receive("MILK", "MILK-MAIN", "QA_BUSAN", 10, -10, 290);
    await receive("LOW", "LOW-MAIN", "QA_ROOM_B", 5, -14, 250);
    await receive("EMPTY", "EMPTY-MAIN", "QA_ROOM_A", 5, -20, 240);
    await receive("EXP", "EXP-OLD", "QA_COLD_A", 7, -40, -10);
    await receive("EXP", "EXP-YESTERDAY", "QA_COLD_A", 5, -15, -1);
    await receive("EXP", "EXP-NEAR", "QA_COLD_A", 6, -12, 12);
    await receive("EXP", "EXP-NORMAL", "QA_COLD_A", 12, -10, 365);
    await receive("RET", "RET-MAIN", "FINISHED_GOODS", 15, -45, 18);
    await receive("RET", "RET-NEW", "FINISHED_GOODS", 12, -20, 400);
    await receive("ADJ", "ADJ-MAIN", "QA_SEOUL", 12, -15, 300);

    await transferWarehouseStock(seedDb, { lotId: lots.get("ADJ-MAIN"), sourceWarehouse: "QA_SEOUL", destinationWarehouse: "QA_BUSAN", quantity: 3, reason: "[테스트] 지방 물류 이동", actorId });
    await adjustLotStockValue(seedDb, { lotId: lots.get("ADJ-MAIN"), warehouse: "QA_SEOUL", quantity: 2, type: "ADJUST", reason: "[테스트] 실재고 조사", actorId });
    await adjustLotStockValue(seedDb, { lotId: lots.get("EXP-OLD"), warehouse: "QA_COLD_A", quantity: -2, type: "DISPOSE", reason: "[테스트] 유통기한 만료 일부 폐기", actorId });

    async function makeOrder(clientIndex, title, contents, offset = 0, status = "RECEIVED") {
      const at = stamp(offset, 8);
      const order = await createOrderValue(seedDb, {
        clientId: clients[clientIndex].id, memo: `[테스트] ${title}`, actorId, now: at,
        items: contents.map(([code, quantity]) => ({ allergenId: allergens.get(code), quantity }))
      });
      await tx.order.update({ where: { id: order.id }, data: { createdAt: at, status } });
      await tx.auditLog.updateMany({ where: { action: "ORDER_CREATE", entityId: order.id }, data: { createdAt: at } });
      return order;
    }

    async function ship(order, allocations, actualOffset, registrationOffset, memo) {
      const at = stamp(registrationOffset, 11);
      const shipment = await processShipment(seedDb, order.id, actorId, at,
        allocations.map(([lot, warehouse, quantity]) => ({ lotId: lots.get(lot), warehouse, quantity })),
        `[테스트] ${memo}`, day(actualOffset));
      await tx.stockMovement.updateMany({ where: { refType: "SHIPMENT", refId: shipment.id }, data: { createdAt: at } });
      await tx.auditLog.updateMany({ where: { action: "SHIPMENT_CREATE", entityId: shipment.id }, data: { createdAt: at } });
      if (shipment.shortageOrder) {
        await tx.order.update({ where: { id: shipment.shortageOrder.id }, data: { createdAt: at } });
        await tx.auditLog.updateMany({ where: { action: "ORDER_CREATE_SHORTAGE_REORDER", entityId: shipment.shortageOrder.id }, data: { createdAt: at } });
      }
      return shipment;
    }

    const byScenario = [];
    async function pending(clientIndex, title, contents, offset, status) {
      const order = await makeOrder(clientIndex, title, contents, offset, status);
      byScenario.push({ orderNo: order.orderNo, scenario: title.split("\n")[0] });
      return order;
    }

    const late = await makeOrder(0, "전날 실제 출고, 오늘 전산 등록", [["D2", 2], ["EGG", 2]], -3);
    await ship(late, [["D2-MAIN", "QA_ROOM_A", 2], ["EGG-MAIN", "QA_COLD_B", 2]], -1, 0, "실제 출고일과 등록일시 비교 및 날짜 수정");
    byScenario.push({ orderNo: late.orderNo, scenario: "전날 출고 / 오늘 등록 내역" });

    const multi = await makeOrder(1, "품목마다 서로 다른 창고 출고 완료", [["EGG", 1], ["MILK", 3]], -1);
    await ship(multi, [["EGG-MAIN", "QA_COLD_C", 1], ["MILK-MAIN", "QA_LAB", 3]], 0, 0, "품목별 다른 창고 정상 출고");

    const partial = await makeOrder(2, "부분 출고 완료 및 부족분 재주문", [["LOW", 7]], -4);
    const partialShipment = await ship(partial, [["LOW-MAIN", "QA_ROOM_B", 2]], -2, -2, "7개 중 2개 출고, 부족분 5개");
    byScenario.push({ orderNo: partialShipment.shortageOrder.orderNo, scenario: "출고예정 탭 부족분 재주문 (5개)" });

    const cancelled = await makeOrder(3, "출고 이력 취소 및 재고 복구", [["D1", 4]], -5);
    const cancelledShipment = await ship(cancelled, [["D1-MAIN", "QA_COLD_A", 4]], -3, -3, "취소 전 정상 출고");
    await reverseShipment(seedDb, cancelledShipment.id, actorId, "[테스트] 출고 취소 및 재배정");
    byScenario.push({ orderNo: cancelled.orderNo, scenario: "출고 취소 이력 / 준비중 재처리" });

    const empty = await makeOrder(4, "전체 수량 출고 후 품절", [["EMPTY", 5]], -12);
    await ship(empty, [["EMPTY-MAIN", "QA_ROOM_A", 5]], -10, -10, "잔량 0개");

    const replacementItems = [];
    for (let index = 0; index < 4; index += 1) {
      const order = await makeOrder(index, `유통기한 임박 교환 사례 ${index + 1}`, [["RET", 2]], -25 + index);
      const shipment = await ship(order, [["RET-MAIN", "FINISHED_GOODS", 2]], -20 + index, -20 + index, "교환 대상 원출고");
      replacementItems.push(await tx.shipmentItem.findFirstOrThrow({ where: { shipmentId: shipment.id } }));
    }
    await confirmReplacement(seedDb, { shipmentItemId: replacementItems[1].id, quantity: 1, actorId });
    const completed = await confirmReplacement(seedDb, { shipmentItemId: replacementItems[2].id, quantity: 1, actorId });
    await completeReplacement(seedDb, { replacementId: completed.id, disposition: "CLIENT_DISPOSED", actorId });
    await confirmReplacement(seedDb, { shipmentItemId: replacementItems[3].id, quantity: 1, actorId, excludeReason: "[테스트] 거래처 사용완료" });
    const normalShipmentItem = await tx.shipmentItem.findFirstOrThrow({ where: { shipment: { orderId: multi.id } } });
    await confirmReplacement(seedDb, { shipmentItemId: normalShipmentItem.id, quantity: 1, actorId, origin: "PRODUCT_DEFECT", reason: "[테스트] 포장 파손 교환 요청" });

    await pending(0, "01 품목별 창고 선택\nD1 냉장 A, 난백 냉장 B, 우유 검사실 출고 요청", [["D1", 4], ["EGG", 3], ["MILK", 2]], 0);
    await pending(1, "02 동일 LOT 여러 창고 분할 배정", [["D1", 18]], 0);
    await pending(2, "03 유통기한 빠른 순 FEFO 배정", [["D1", 6]], -1);
    await pending(3, "04 부분 출고: 부족 시약 현재고 3개, 주문 8개", [["LOW", 8], ["D2", 2]], 0);
    await pending(4, "05 품절 시약 및 정상 재고 혼합 주문", [["EMPTY", 2], ["MILK", 2]], -2);
    await pending(0, "06 실제 출고일을 어제로 선택하여 QA-EXP-YESTERDAY 배정", [["EXP", 3]], 0);
    await pending(1, "07 출고 준비중 상태 및 다품목 배정", [["D2", 2], ["EGG", 2]], -1, "READY_TO_SHIP");
    await pending(2, "08 주문 메모 줄바꿈\n오전 10시 이전 납품\n냉장 보관 및 수령자 확인", [["MILK", 4]], 0);
    await pending(3, "09 창고 이동 후 출고 배정 확인", [["ADJ", 4]], -3);
    await pending(4, "10 유통기한 임박·만료·정상 LOT 비교", [["EXP", 4]], -2);
    await pending(0, "11 창고 코드 검색 및 출고", [["D1", 3], ["D2", 2]], -4);
    await pending(1, "12 주문 취소 상태 조회", [["D2", 2]], -5, "CANCELLED");

    return { scenarios: byScenario, warehouses: warehouseDefinitions.length, reagents: allergens.size, lots: lots.size, clients: clients.length };
  }, { isolationLevel: "Serializable", timeout: 120_000, maxWait: 10_000 });

  console.log(JSON.stringify(report, null, 2));
} finally {
  await vite.close();
  await prisma.$disconnect();
}
