/** Explicit readers for the two persisted private Classic result contracts. */
const legacyInitialization=["schema","assignment","rulesetRef","legacySeats","participants","engineVersion","startingTiles","classification","contentVersion","startingPlayer","contentChecksum"].sort();
const legacyReceipt=["schema","engineVersion","rulesetRef","result","revision","sequence"].sort();
const exactKeys=(value:any,keys:readonly string[])=>value&&typeof value==="object"&&!Array.isArray(value)&&JSON.stringify(Object.keys(value).sort())===JSON.stringify(keys);
export function privateClassicResultProvenance(initialization:any,result:any){
  if(result?.schema!==1)throw Error("Unsupported private Classic result contract.");
  const policy=Object.hasOwn(initialization??{},"lifecyclePolicy"),checksum=Object.hasOwn(initialization??{},"lifecyclePolicyChecksum");
  if(policy&&checksum&&["engine","lifecycle"].includes(result.source)&&result.engineRecordComplete===(result.source==="engine"))
    return {version:"private-classic-lifecycle-result-v1",source:result.source as "engine"|"lifecycle",engineRecordComplete:result.engineRecordComplete as boolean};
  // Accepted D-E archives predate lifecycle results. Their closed original
  // receipt denotes engine completion; it must still pass deterministic replay,
  // captured roster/deck/command/result checks and the private-settlement guard.
  if(!policy&&!checksum&&initialization?.schema===1&&initialization.classification==="private-development"&&exactKeys(initialization,legacyInitialization)&&exactKeys(result,legacyReceipt))
    return {version:"private-classic-original-result-v1",source:"engine" as const,engineRecordComplete:true};
  throw Error("Unsupported private Classic result provenance; historical records were not rewritten.");
}
