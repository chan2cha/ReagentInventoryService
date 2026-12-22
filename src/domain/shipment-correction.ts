export type ShipmentCorrectionAllocation = {
  orderItemId: string;
  lotId: string;
  warehouse: string;
  quantity: number;
};

export type ShipmentCorrectionInput = {
  snapshot: string;
  allocations: ShipmentCorrectionAllocation[];
};

export function shipmentAllocationKey(lotId: string, warehouse: string) {
  return `${lotId}:${warehouse}`;
}

export function shipmentItemsSnapshot(items: readonly {
  id: string;
  reagentLotId: string;
  warehouse: string;
  quantity: number;
  allergenId: string;
}[]) {
  return JSON.stringify(items.map((item) => [
    item.id, item.reagentLotId, item.warehouse, item.allergenId, item.quantity
  ]).sort((left, right) => String(left[0]).localeCompare(String(right[0]))));
}
