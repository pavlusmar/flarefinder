// Product facts and qualification questions. These describe possible deployments,
// never the prospect's stack. All rows are supplied after business analysis.
const capabilities = [
  ["Build","AI Gateway","ai-gateway","Shared inference controls","Route supported provider requests through a gateway","Internal proxy or provider gateway","Retain proprietary models, product logic and evaluation criteria","Sensitive prompt logging, incompatible endpoints or adequate existing controls","Avoid building common request controls","Which parts of the gateway are already working, and which decisions would you revisit?"],
  ["Build","Workers","workers","Deploy short request-handling logic","Run a compatible handler close to its caller or data","Lambda or application servers","Move a bounded handler alongside the origin","Runtime compatibility, CPU limits and distance to data","Shorten delivery or request paths","Where does this handler spend its time?"],
  ["Build","Workers AI","workers-ai","Operate inference for a supported model","Bind a supported model or call the hosted API","Bedrock or self-hosted inference","Evaluate one task against the incumbent model","Model availability, residency and output quality","Reduce model operations work","Which evaluation would justify changing inference endpoints?"],
  ["Build","Agents SDK","agents","Maintain long-running agent state","Deploy a Worker with agent instances backed by Durable Objects","In-house orchestration or managed agents","Pilot one stateful workflow while retaining tools and data in place","State boundaries, tool permissions and residency","Simplify resumption and interaction","Which agent needs to resume after an interruption?"],
  ["Build","Sandbox SDK","sandbox","Run isolated code for an agent","Create isolated execution environments from a Worker","Container-based execution service","Offload selected code execution separately from orchestration","Image, network, credentials and isolation requirements","Reduce execution environment maintenance","What can the code read, write or reach?"],
  ["Build","Durable Objects","durable-objects","Coordinate state per entity","Choose an object key and route events to its instance","Database locks or actor services","Coordinate one session or room","Hot keys and cross-object transactions","Reduce coordination work","Which events must be serialized together?"],
  ["Build","R2","r2","Store and serve objects","Use an object API and plan transfer and access policy","S3 or other object storage","Serve selected objects before considering migration","Data location, operations, transfer path and incumbent commitments","Change storage and distribution economics","Who owns delivery and what billable reads or transfers occur?"],
  ["Build","D1","d1","Relational storage for Worker applications","Use a SQLite-compatible schema and binding","RDS or embedded SQL","Start with a bounded application dataset","Transaction shape, database size and compatibility","Simplify operations for small relational applications","What consistency and write patterns are required?"],
  ["Connect","CDN","cache","Deliver cacheable content","Proxy eligible content and configure caching rules","CloudFront or another CDN","Test a traffic subset","Personalized responses and origin database bottlenecks","Reduce origin traffic and delivery time","Which responses can you cache safely and where is the delay?"],
  ["Connect","DNS","dns","Resolve application domains reliably","Control authoritative records or delegation","Route 53 or registrar DNS","Plan delegation and rollback","Stable incumbent without operational gap","Simplify DNS operations","What operational change makes DNS worth revisiting?"],
  ["Connect","Cloudflare WAN","cloudflare-one/networks","Connect sites and cloud networks","Establish supported tunnels or interconnects","MPLS or SD-WAN","Connect a selected site or network","Routing ownership, overlap and failover constraints","Reduce network operations and improve connectivity","Which site or network path needs to change?"],
  ["Protect","API Shield","api-shield","Control exposed API requests","Proxy relevant endpoints and establish schemas and identity requirements","API gateway, JWT validation or custom authorisation","Complement central token issuance and application permissions","Existing controls covering the same threat","Reduce exposure on uncovered endpoints","Which external or agent calls are outside current schema and abuse controls?"],
  ["Protect","WAF and DDoS protection","waf","Protect public applications against unwanted traffic","Route traffic and tune application rules","AWS WAF or another protection service","Test specific uncovered patterns","Equivalent incumbent coverage and false-positive cost","Reduce incident impact","What traffic gets through existing controls and with what impact?"],
  ["Protect","Cloudflare Access","cloudflare-one/access-controls","Restrict workforce or contractor access","Connect the identity provider and onboard an internal application","VPN or existing ZTNA","Complement workforce identity and device controls","Customer API permissions and cloud resource IAM have different boundaries","Simplify access to internal applications","Whose access to which private application is changing?"]
];
export function capabilityProfiles() {
  return capabilities.map(([pillar,product,path,problem,deployment,incumbent,positioning,limitations,value,question])=>({
    pillar,product,docs:"https://developers.cloudflare.com/"+path+"/",problem,deployment,incumbent,positioning,limitations,value,question
  }));
}

// These cues select product documentation for the analyst. They supply no evidence of need.
const workloadCues:Record<string,RegExp>={
  "AI Gateway":/model.serving|inference|gateway|language model|\bllm\b/i,
  "Workers AI":/model.serving|model hosting|inference|language model/i,
  "Workers":/serverless|request handler|webhook|edge comput/i,
  "Agents SDK":/agentic|\bagents?\b|orchestrat/i,
  "Sandbox SDK":/untrusted code|sandbox|code execution/i,
  "Durable Objects":/synchroni[sz]|multiplayer|per.room|actor model/i,
  "R2":/object storage|bucket|egress|large binary|media asset/i,
  "D1":/sqlite|relational storage/i,
  "CDN":/cacheable|content delivery|media delivery|origin traffic/i,
  "DNS":/\bdns\b|domain resolution/i,
  "Cloudflare WAN":/sd.wan|private network|branch connectivity/i,
  "API Shield":/customer.facing api|external api|api gateway|webhook|api endpoint/i,
  "WAF and DDoS protection":/unwanted traffic|ddos|bot traffic|application firewall/i,
  "Cloudflare Access":/workforce access|employee access|internal app|private app|contractor access/i
};
export function relevantProfiles(excerpts:string) {
  return capabilityProfiles().filter(cap=>workloadCues[cap.product]?.test(excerpts)
    || excerpts.toLowerCase().includes("cloudflare "+cap.product.toLowerCase()));
}
