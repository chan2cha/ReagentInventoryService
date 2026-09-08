-- 입고일보다 이전이거나 같은 유통기한도 업무상 등록할 수 있도록 허용한다.
ALTER TABLE "ReagentLot"
    DROP CONSTRAINT IF EXISTS "ReagentLot_expiration_after_received_check";
