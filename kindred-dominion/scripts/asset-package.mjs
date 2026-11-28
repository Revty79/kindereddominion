import {readFile} from "node:fs/promises";
import {loadTS} from "./tooling.mjs";
import {readPackageBytes,validateImage as image,safePath,digest} from "./package-core.mjs";
export {safePath,digest};
let helpers;
async function shared(){return helpers??=Promise.all([loadTS("src/assets/artwork.ts","asset-sniff"),loadTS("src/content/validation.ts","content-validation")]).then(([a,v])=>({...a,...v}));}
export async function validateImage(bytes,mime,filename){return image(bytes,mime,filename,await shared());}
export async function readPackage(file){return readPackageBytes(await readFile(file),await shared());}
