export function safeTree(value:unknown,depth=0):void{
  if(depth>70)throw Error("Import nesting exceeds the supported limit.");
  if(value&&typeof value==="object")for(const[key,child]of Object.entries(value)){
    if(["__proto__","prototype","constructor"].includes(key))throw Error("Unsafe object key in import.");
    safeTree(child,depth+1);
  }
}
