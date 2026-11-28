/** A write's caller must wait for the current read, including a superseding refresh. */
export async function awaitLatestRefresh(first:Promise<void>,latest:()=>Promise<void>|null):Promise<void>{
  let current=first;
  for(;;){
    let failed=false,failure:unknown;
    try{await current;}catch(error){failed=true;failure=error;}
    const next=latest();
    if(next&&next!==current){current=next;continue;}
    if(failed)throw failure;
    return;
  }
}
