"use client";

/** 여러 주문 품목과 수량을 직접 편집하는 폼이다. */

import { ItemEditor } from "./item-editor";
import type { OrderSetSummary } from "@/domain/order-sets";
import { useMemo, useState } from "react";
import { ProgressLink } from "@/app/progress-link";
import { SearchableSelect, type SearchableSelectOption } from "@/app/searchable-select";
import { SubmitButton } from "../../submit-button";
import { createOrder } from "./actions";
import { OrderImageInput } from "./order-image-input";
import type { OrderFormAllergen, OrderFormClient } from "./order-form-data";

type OrderFormProps = {
  sets?: OrderSetSummary[];
  clients: OrderFormClient[];
  allergens: OrderFormAllergen[];
};

export function OrderForm({ clients, allergens, sets = [] }: OrderFormProps) {
  const [clientId, setClientId] = useState("");
  const canSubmit = clients.length > 0 && allergens.length > 0;
  const clientOptions = useMemo<SearchableSelectOption[]>(() => clients.map((client) => ({
    id: client.id,
    label: client.name,
    description: [client.region, client.deliveryDepartment, `담당 ${client.manager}`].filter(Boolean).join(" · "),
    keywords: [client.name, client.region ?? "", client.manager, client.deliveryDepartment ?? ""]
  })), [clients]);
  return (
    <form action={createOrder} className="entry-form order-entry-form">
      <SearchableSelect
        className="wide"
        disabled={!canSubmit}
        label="거래처"
        name="clientId"
        onChange={setClientId}
        options={clientOptions}
        placeholder="거래처명, 지역, 담당자, 납품과 검색"
        required
        value={clientId}
      />

      <ItemEditor allergens={allergens} disabled={!canSubmit} sets={sets} />

      <OrderImageInput />

      <label className="wide">
        메모
        <textarea name="memo" placeholder="주문 메모를 입력하세요" rows={4} />
      </label>
      <div className="form-actions">
        <ProgressLink className="secondary-button" href={"/orders" as never}>
          취소
        </ProgressLink>
        <SubmitButton
          className="primary-button"
          confirmMessage={`${clients.find(client => client.id === clientId)?.name ?? "선택한 거래처"}의 주문을 등록하시겠습니까?`}
          disabled={!canSubmit}
          pendingLabel="저장 중..."
        >
          주문 저장
        </SubmitButton>
      </div>
    </form>
  );
}
