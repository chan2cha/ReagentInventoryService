import type {UserRole} from "@prisma/client";
import {can} from "./access";
import {catalog} from "./reports/catalog.mjs";

export function allowedReports(role:UserRole){
  if(!can(role,"DATA_EXPORT"))return [];
  return catalog.filter(({key})=>{
    if(key==="sets")return can(role,"ORDER_WRITE");
    if(key==="replacements")return can(role,"SHIPMENT_WRITE");
    return true;
  }).map(({key})=>key);
}
