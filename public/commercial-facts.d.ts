type FinancialObservation = {
  ref:string; value:string; quote:string; url:string; source:string;
  periods?:string[]; currencies?:string[]; basis?:string;
};
export function commercialFacts(company:{name:string},sources:{title:string;snippet:string;url:string}[]):
  Record<"headcount"|"funding"|"revenue",FinancialObservation[]>;
