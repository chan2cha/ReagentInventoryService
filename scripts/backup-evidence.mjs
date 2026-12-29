import {createHash} from "node:crypto";
const sha=s=>createHash("sha256").update(s).digest("hex");

// Hash all values including image bytes inside the DB. Only the final digest leaves it.
// A stable ordered multiset keeps duplicates significant without depending on physical row order.
export async function evidence(client,tables){
  await client.query("SET LOCAL timezone='UTC'");
  await client.query("SET LOCAL datestyle='ISO, YMD'");
  await client.query("SET LOCAL bytea_output='hex'");
  await client.query("SET LOCAL search_path=public,pg_catalog");
  const hashes={};
  const names=Object.keys(tables);
  if(names.some(k=>!/^("[A-Za-z][A-Za-z0-9_]*"|[a-z_][a-z0-9_]*)$/.test(k)))throw new Error("Unexpected table name");
  const result=await client.query(names.map((name,i)=>`SELECT ${i} AS i,
      encode(sha256(convert_to(coalesce(string_agg(d,'' ORDER BY d COLLATE "C"),''),'UTF8')),'hex') AS digest
      FROM (SELECT encode(sha256(convert_to(row_to_json(t)::text,'UTF8')),'hex') AS d FROM public.${name} t) x`).join(" UNION ALL "));
  for(const {i,digest} of result.rows) hashes[names[i]]=digest;
  const definitions=[
    `SELECT table_name,column_name,udt_name,is_nullable,column_default,character_maximum_length,numeric_precision,numeric_scale,datetime_precision,is_identity,is_generated
      FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name COLLATE "C",ordinal_position`,
    `SELECT conrelid::regclass::text AS tbl,conname,pg_get_constraintdef(oid) AS body FROM pg_constraint WHERE connamespace='public'::regnamespace`,
    `SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='public'`,
    `SELECT t.typname,e.enumlabel FROM pg_enum e JOIN pg_type t ON e.enumtypid=t.oid WHERE t.typnamespace='public'::regnamespace ORDER BY t.typname COLLATE "C",e.enumsortorder`,
    `SELECT tgrelid::regclass::text AS tbl,tgname,pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace)`
  ];
  const schema=[];
  for(const [i,sql] of definitions.entries()){
    const rows=(await client.query(sql)).rows.map(v=>JSON.stringify(v));
    schema.push(i===0||i===3?rows:rows.sort());
  }
  return {hashes,schemaHash:sha(JSON.stringify(schema))};
}
export function compare(archive,source,copy) {
  const tables=new Set([...Object.keys(source.tables),...Object.keys(copy.tables)]);
  const rows=[...tables].map(k=>{
    const a=source.tables[k],b=copy.tables[k],hash=source.hashes?.[k];
    const result=a!==b?"불일치":!hash?"확인 필요":hash===copy.hashes[k]?"정상":"불일치";
    return {table:k.replaceAll('"',""),source:a===undefined?null:Number(a),restored:b===undefined?null:Number(b),result};
  });
  const schema=!source.schemaHash?"미검증":source.schemaHash===copy.schemaHash?"정상":"불일치";
  return {kind:"restore-v1",archive,sha256:source.sha256,snapshotAt:source.snapshotAt,checkedAt:new Date().toISOString(),schema,rows};
}
