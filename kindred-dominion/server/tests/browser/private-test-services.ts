/** Test-only TLS boundary. No trust-store changes and no hosted target access. */
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import http from "node:http";
import {spawnSync} from "node:child_process";
import type {BackendConfig} from "../../config";
import {releaseServices} from "./release-services";

export function isolatedPrivateTestServices(config:BackendConfig,directory:string){
  const manifest=JSON.parse(fs.readFileSync(".local/v1.3d/postgres/instance.json","utf8")),origin=new URL(config.origin);
  if(config.environment!=="test"||config.host!=="127.0.0.1"||config.port!==manifest.port||config.port===5432||config.user!=="kindred_test"||![...manifest.testDatabases??[]].includes(config.database)||config.isolationToken!==manifest.instanceId||!config.secure||origin.protocol!=="https:"||origin.hostname!=="127.0.0.1"||config.registration!=="invite"||!config.privateMultiplayerTestReviewed||!config.privateMultiplayer||config.localTestingAcquisition||config.commerceMode!=="disabled"||config.economyEnabled)throw Error("Private TEST acceptance requires a freshly registered owned disposable TEST target, closed commercial paths and secure loopback origin.");
  const local=path.resolve(".local"),resolved=path.resolve(directory),relative=path.relative(local,resolved);
  if(relative.startsWith("..")||path.isAbsolute(relative))throw Error("TLS fixture files must remain ignored and local.");
  const frontendPort=Number(origin.port)-1,services=releaseServices(config.apiPort,frontendPort,"dist-player",{logDirectory:directory}),key=path.join(resolved,"tls.private.key"),cert=path.join(resolved,"tls.crt");let proxy:https.Server|null=null;
  return {
    async start(){
      fs.mkdirSync(resolved,{recursive:true});const certificateConfig=path.join(resolved,"openssl-fixture.cnf");
      fs.writeFileSync(certificateConfig,"[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=127.0.0.1\n");
      const executable=process.env.KINDRED_TEST_OPENSSL??(process.platform==="win32"?"C:/Program Files/Git/usr/bin/openssl.exe":"openssl"),result=spawnSync(executable,["req","-config",certificateConfig,"-x509","-newkey","rsa:2048","-nodes","-keyout",key,"-out",cert,"-days","1","-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1"],{windowsHide:true,encoding:"utf8"});
      fs.writeFileSync(path.join(resolved,"tls-generation.log"),result.stdout+"\n"+result.stderr);
      if(result.status!==0)throw Error("Disposable self-signed TLS fixture generation failed.");
      await services.start();proxy=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(request,response)=>{
        const upstream=http.request({host:"127.0.0.1",port:frontendPort,path:request.url,method:request.method,headers:{...request.headers,"x-forwarded-proto":"https"}},incoming=>{response.writeHead(incoming.statusCode??502,incoming.headers);incoming.pipe(response);});
        upstream.on("error",()=>{if(!response.headersSent)response.writeHead(502);response.end();});request.on("aborted",()=>upstream.destroy());request.pipe(upstream);
      });await new Promise<void>((resolve,reject)=>{proxy!.once("error",reject);proxy!.listen(Number(origin.port),"127.0.0.1",resolve);});
    },
    async stop(){if(proxy){proxy.closeAllConnections();await new Promise<void>(resolve=>proxy!.close(()=>resolve()));proxy=null;}await services.stop();},
    async restartBackendAndFrontend(){await services.restart();}
  };
}
