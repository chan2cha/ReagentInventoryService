import type {Sheet} from "./data.mjs";
export function splitSheets(sheets:Sheet[]):Sheet[][];
export function workbook(sheets:Sheet[],meta:{environment:string;title:string;at:Date;part:string;user:string;details:Record<string,string>},part:Sheet[]):Promise<Buffer>;
