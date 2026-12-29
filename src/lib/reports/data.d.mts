export type Row=Record<string,string|number|null>;
export type Sheet={ key:string;title:string;columns:string[];rows:Row[] };
export function collect(query:(sql:string)=>Promise<{payload:string}[]>,dataset:string,filters:Record<string,string>,now:Date,allowed?:string[],admin?:boolean):Promise<Sheet[]>;
export function summarize(sheet:Sheet): Row;
