export type Block = {type:'text'|'math'|'score';value:string} | {type:'figure';src:string;width:number;height:number;width_mm:number;row_group?:string} | {type:'table';rows:Block[][][]};
export type AnswerStatus = 'source'|'missing'|'not_ingested';
export interface Paper {
  paper_id:string;
  collection_id:string;
  source_document_id?:string;
  title:string;
  target_year:number|null;
  target_session:string|null;
  exam_year:number|null;
  exam_month:number|null;
  exam_date?:string|null;
  date_basis?:string;
  exam_kind:string;
  official_session:string|null;
  original_classification:string;
  question_count:number;
  source_answer_count:number;
  h?:string;
}
export interface Summary {
  id:string;
  paper_id:string;
  number:string;
  order:number;
  type:string;
  topics:string[];
  answer_status:AnswerStatus;
}
export interface AiReference {label:string;key:string|null;condition:{key:string;text:string}|null;note:string|null;body:Block[];}
export interface Question extends Summary {
  source_question_id:string;
  fingerprint:string;
  body:Block[];
  choices:Block[][];
  answer:{status:AnswerStatus;key:string|null;body:Block[]};
  ai_reference?:AiReference;
}
export interface Catalog {
  schema_version:number;
  version:string;
  snapshot_date:string;
  papers:Paper[];
  collections:{collection_id:string;label:string;target_year:number|null;target_session:string|null;paper_count:number;question_count:number;source_answer_count:number;explicitly_missing_answer_count:number;answer_not_ingested_count:number}[];
}
export interface Selection {id:string;fingerprint:string;}
