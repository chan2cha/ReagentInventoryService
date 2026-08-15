# ERD

This document summarizes the current database model defined in `prisma/schema.prisma`.

## User-Facing Terminology

The Prisma schema keeps technical names for consistency, while the UI now uses friendlier operational terms.

| Schema Term | User-Facing Term |
|---|---|
| `Allergen` | 시약 |
| `ReagentLot` | 제조번호·유통기한이 같은 공통 LOT |
| `Receiving` | 개별 입고 건 |
| `lotNo` | 제조번호 |
| `expirationDate` | 유통기한 |
| `WarehouseStock.quantity` | 창고별 현재 수량의 단일 원천 |
| `initialQuantity` | 정상 입고 건 수량 합계 |
| `StockMovement` | 입출고 이력 |
| `REVERSE` | 출고취소/재고복구 기록 |
| `TRANSFER` | 창고 간 재고 이동 기록 |
| FEFO | 유통기한 빠른 순 |

## Diagram

```mermaid
erDiagram
  User {
    string id PK
    string loginId UK
    string email
    string name
    string passwordHash
    UserRole role
    boolean isActive
    datetime createdAt
    datetime updatedAt
  }

  Allergen {
    string id PK
    string code UK
    string name
    string category
    boolean isActive
    datetime createdAt
    datetime updatedAt
  }

  ReagentLot {
    string id PK
    string allergenId FK
    string lotNo
    datetime expirationDate
    datetime receivedDate
    int initialQuantity
    string memo
    boolean isActive
    datetime createdAt
    datetime updatedAt
  }

  Receiving {
    string id PK
    string reagentLotId FK
    string warehouse
    int quantity
    datetime receivedDate
    string memo
    ReceivingOrigin origin
    ReceivingStatus status
    string createdBy FK
    string cancelledBy FK
    string cancellationReason
    datetime cancelledAt
    datetime createdAt
    datetime updatedAt
  }

  WarehouseStock {
    string reagentLotId PK,FK
    string warehouse PK
    int quantity
    datetime createdAt
    datetime updatedAt
  }

  Warehouse {
    string id PK
    string code UK
    string name UK
    boolean isActive
    datetime createdAt
    datetime updatedAt
  }

  Client {
    string id PK
    string name
    string region
    string managerName
    string deliveryDepartment
    string memo
    boolean isActive
    datetime createdAt
    datetime updatedAt
  }

  Order {
    string id PK
    string orderNo UK
    string clientId FK
    OrderStatus status
    string memo
    string createdBy FK
    datetime createdAt
    datetime updatedAt
  }

  OrderImage {
    string id PK
    string orderId FK,UK
    string fileName
    string contentType
    int byteSize
    bytes data
    datetime createdAt
  }

  OrderItem {
    string id PK
    string orderId FK
    string allergenId FK
    int quantity
  }

  Shipment {
    string id PK
    string orderId FK
    ShipmentStatus status
    string shippedBy FK
    datetime shippedAt
    string memo
  }

  ShipmentItem {
    string id PK
    string shipmentId FK
    string reagentLotId FK
    string allergenId FK
    string warehouse
    int quantity
  }

  StockMovement {
    string id PK
    string reagentLotId FK
    StockMovementType type
    int quantity
    string warehouse
    string destinationWarehouse
    string reason
    string refType
    string refId
    string createdBy FK
    datetime createdAt
  }

  AuditLog {
    string id PK
    string action
    string entityType
    string entityId
    string description
    string actorId FK
    datetime createdAt
  }

  User ||--o{ Order : creates
  User ||--o{ Shipment : ships
  User ||--o{ StockMovement : records
  User ||--o{ AuditLog : acts
  User ||--o{ Receiving : creates_or_cancels

  Allergen ||--o{ ReagentLot : has
  Allergen ||--o{ OrderItem : ordered_as

  Client ||--o{ Order : places

  Order ||--o{ OrderItem : contains
  Order ||--o| OrderImage : has
  Order ||--o{ Shipment : ships_as

  Shipment ||--o{ ShipmentItem : contains
  ReagentLot ||--o{ ShipmentItem : allocated_from
  ReagentLot ||--o{ WarehouseStock : stored_as
  ReagentLot ||--o{ StockMovement : tracked_by
  ReagentLot ||--o{ Receiving : received_as
```

`WarehouseStock.warehouse`, `ShipmentItem.warehouse`, and the movement warehouse fields store `Warehouse.code` values as text. The current database does not declare foreign keys for those historical code fields; application writes validate them against active warehouse master rows.

## Tables

| Table | Purpose |
|---|---|
| `User` | System user and role information. |
| `Allergen` | Master data for allergen/reagent item codes. |
| `ReagentLot` | Stable shared LOT identity and expiration data. |
| `Receiving` | One receipt event for a LOT, including quantity, warehouse, origin, and cancellation state. |
| `WarehouseStock` | The authoritative mutable quantity for one LOT and warehouse. |
| `Warehouse` | Administrator-maintained warehouse code, label, and active state. |
| `Client` | Customer or hospital information. |
| `Order` | Customer order header. |
| `OrderImage` | Optional authenticated image attachment, one per order. |
| `OrderItem` | Allergen and quantity requested in an order. |
| `Shipment` | Shipment header for an order. |
| `ShipmentItem` | Actual LOT allocations shipped. |
| `StockMovement` | Inventory movement audit log. |
| `AuditLog` | Actor-linked audit record for critical business and administration operations. |

## Core Rules

| Rule | Definition |
|---|---|
| Allergen code uniqueness | `Allergen.code` is unique. |
| User login ID uniqueness | `User.loginId` is unique. |
| Order number uniqueness | `Order.orderNo` is unique. |
| Order image | `OrderImage.orderId` is unique; content is JPEG/PNG/WebP, 1–3 MiB, and byte length must match metadata. |
| LOT uniqueness | `ReagentLot` is unique by `allergenId + lotNo + expirationDate`. |
| Repeated receipts | Any number of `Receiving` rows may reference the same `ReagentLot`. |
| Warehouse balance unit | Inventory is managed by the unique `reagentLotId + warehouse` balance; `ReagentLot` does not duplicate current quantity. |
| Shipment allocation | Actual outbound stock is recorded through `ShipmentItem.reagentLotId` and `ShipmentItem.warehouse`. |
| Finished-goods shipment | Normal and replacement shipments allocate only `FINISHED_GOODS` balances. |
| Movement audit | Stock changes are tracked through `StockMovement`; a partial warehouse move is one `TRANSFER` row with source and destination. |
| Disposal distinction | Moving into `DISPOSAL` preserves physical quantity; `DISPOSE` removes quantity after actual disposal. |

## Enums

### UserRole

| Value | Meaning |
|---|---|
| `ADMIN` | Administrator |
| `ORDER_MANAGER` | Order manager |
| `SHIPMENT_MANAGER` | Shipment manager |
| `VIEWER` | Read-only user |

### OrderStatus

| Value | Meaning |
|---|---|
| `RECEIVED` | Order received |
| `READY_TO_SHIP` | Ready to ship |
| `SHIPPED` | Shipped |
| `CANCELLED` | Cancelled |

### ShipmentStatus

| Value | Meaning |
|---|---|
| `SHIPPED` | Shipped |
| `CANCELLED` | Cancelled |

### StockMovementType

| Value | Meaning |
|---|---|
| `IN` | Inbound stock |
| `OUT` | Outbound stock |
| `ADJUST` | Manual adjustment |
| `DISPOSE` | Disposal |
| `REVERSE` | Shipment cancellation / stock restoration |
| `TRANSFER` | Warehouse-to-warehouse transfer with zero total inventory delta |

### Default Warehouse Codes

Warehouse codes are administrator-maintained master data rather than a database enum. A fresh database starts with these five rows:

| Value | Meaning |
|---|---|
| `FINISHED_GOODS` | 완제품 |
| `SAMPLE` | 검체 |
| `RETURNED` | 반품 |
| `NONCONFORMING` | 부적합 |
| `DISPOSAL` | 폐기 |

## Indexes

| Model | Index |
|---|---|
| `Allergen` | `name` |
| `ReagentLot` | `lotNo` |
| `ReagentLot` | `expirationDate` |
| `WarehouseStock` | `warehouse, quantity` |
| `Order` | `status` |
| `Order` | `createdAt` |
| `AuditLog` | `createdAt` |
| `AuditLog` | `entityType, entityId` |
| `AuditLog` | `actorId` |
| `Shipment` | `shippedAt` |
| `StockMovement` | `createdAt` |
| `StockMovement` | `warehouse, createdAt` |
| `StockMovement` | `destinationWarehouse, createdAt` |
