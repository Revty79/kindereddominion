/** Operator opt-in only; this never approves public/ranked play or an economy. */
export function privateMultiplayerEnvironmentPolicy(environment:string,enabledValue:string|undefined,reviewedValue:string|undefined){
  if(!["dev","integration","test","prod"].includes(environment))throw Error("Unsupported private multiplayer environment.");
  for(const [name,value] of [["PRIVATE_MULTIPLAYER_ENABLED",enabledValue],["PRIVATE_MULTIPLAYER_TEST_REVIEWED",reviewedValue]])
    if(value!==undefined&&value!=="true"&&value!=="false")throw Error("Invalid "+name);
  const enabled=enabledValue==="true",testReviewed=reviewedValue==="true";
  if(testReviewed&&environment!=="test")throw Error("Private TEST review applies only to TEST; production remains disabled.");
  if(enabled&&environment==="prod")throw Error("Private multiplayer cannot be enabled in production.");
  if(enabled&&environment==="test"&&!testReviewed)throw Error("Private hosted TEST requires explicit operator review of its private policies and safeguards.");
  return {enabled,testReviewed};
}
