import "./style.css";
import { configure, identity, submitPost, getPostsStateless } from "deso-protocol";

// We still use deso-protocol for Identity + submitPost.
// For reading posts by hash we use the node REST endpoints directly,
// because different SDK versions wrap GetPostsStateless differently.
window.DesoProtocol = { configure, identity, submitPost, getPostsStateless };

const NODE = "https://node.deso.org";
const enc = new TextEncoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toBase64(u8){let s="";for(let i=0;i<u8.length;i++)s+=String.fromCharCode(u8[i]);return btoa(s);}
function fromBase64(b64){const bin=atob(b64);const u8=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u8[i]=bin.charCodeAt(i);return u8;}
async function sha256Hex(u8){const hash=await crypto.subtle.digest("SHA-256",u8);return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");}
function chunkBytes(u8,cs){const out=[];for(let i=0;i<u8.length;i+=cs)out.push(u8.slice(i,i+cs));return out;}
function concatU8(arr){const total=arr.reduce((s,a)=>s+a.length,0);const out=new Uint8Array(total);let off=0;for(const a of arr){out.set(a,off);off+=a.length;}return out;}

function parseChunkHashesFromManifest(body){
  const lines=(body||"").replace(/\r/g,"").split("\n").map(l=>l.trim()).filter(Boolean);
  const idx=lines.findIndex(l=>l.toLowerCase()==="chunks:");
  if(idx===-1) throw new Error("Manifest nema 'chunks:'");
  return lines.slice(idx+1);
}

function extractPostHashHex(res){
  return res?.PostHashHex||res?.postHashHex||res?.submittedTransactionResponse?.PostHashHex||
    res?.submittedTransactionResponse?.PostEntryResponse?.PostHashHex||res?.SubmittedTransactionResponse?.PostHashHex||
    res?.SubmittedTransactionResponse?.PostEntryResponse?.PostHashHex||res?.PostEntryResponse?.PostHashHex||null;
}

async function fetchPostsForPublicKey(publicKey,numToFetch=75){
  const resp=await fetch(`${NODE}/api/v0/get-posts-for-public-key`,{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({PublicKeyBase58Check:publicKey,ReaderPublicKeyBase58Check:publicKey,NumToFetch:numToFetch})
  });
  if(!resp.ok) throw new Error(`get-posts-for-public-key HTTP ${resp.status}`);
  return await resp.json();
}

async function waitForUploadedPostHash({updaterPk,uploadId,t,i}){
  for(let attempt=0;attempt<35;attempt++){
    const data=await fetchPostsForPublicKey(updaterPk,75);
    const posts=data?.Posts||[];
    const found=posts.find(p=>{
      const ex=p?.PostExtraData||{};
      if(ex.a!=="jsb"||ex.u!==uploadId||ex.t!==t) return false;
      return t==="c" ? String(ex.i)===String(i) : true;
    });
    if(found?.PostHashHex) return found.PostHashHex;
    await sleep(900);
  }
  throw new Error("Post nije pronađen na feedu (timeout).");
}

// --- read by hash via /get-single-post (docs: Post Endpoints) ---
async function getSinglePostByHash(postHashHex){
  const resp = await fetch(`${NODE}/api/v0/get-single-post`,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({
      PostHashHex: postHashHex,
      FetchParents: false,
      CommentOffset: 0,
      CommentLimit: 0,
      AddGlobalFeedBool: false,
    })
  });
  if(!resp.ok) throw new Error(`get-single-post HTTP ${resp.status}`);
  const data = await resp.json();
  const post = data?.PostFound;
  if(!post) throw new Error("get-single-post: PostFound missing");
  return post;
}

// Concurrency-limited fetch for many hashes (fast, but gentle on node)
async function fetchManyPostsByHash(hashes, concurrency = 8){
  const out = new Array(hashes.length);
  let idx = 0;

  async function worker(){
    while(true){
      const my = idx++;
      if(my >= hashes.length) return;
      out[my] = await getSinglePostByHash(hashes[my]);
      await sleep(80);
    }
  }

  const workers = Array.from({length: Math.min(concurrency, hashes.length)}, () => worker());
  await Promise.all(workers);
  return out;
}

async function loadAndRunBundle({manifestHash, expectedOwnerPk, mountId="onchain-root"}){
  const manifestPost = await getSinglePostByHash(manifestHash);

  if(expectedOwnerPk && manifestPost.PosterPublicKeyBase58Check !== expectedOwnerPk){
    throw new Error("Manifest nije od očekivanog autora.");
  }

  const expectedSha = manifestPost.PostExtraData?.h;
  if(!expectedSha) throw new Error("Manifest nema PostExtraData.h (sha256).");

  const chunkHashes = parseChunkHashesFromManifest(manifestPost.Body || "");
  if(!chunkHashes.length) throw new Error("Manifest nema chunk hashove.");

  const posts = await fetchManyPostsByHash(chunkHashes, 8);

  const chunks = posts.map(p=>{
    if(expectedOwnerPk && p.PosterPublicKeyBase58Check !== expectedOwnerPk){
      throw new Error("Chunk nije od očekivanog autora.");
    }
    const idx = Number(p.PostExtraData?.i);
    const d = p.PostExtraData?.d;
    if(!Number.isFinite(idx) || !d) throw new Error("Chunk nema i/d u PostExtraData.");
    return { i: idx, u8: fromBase64(d) };
  }).sort((a,b)=>a.i-b.i).map(x=>x.u8);

  const full = concatU8(chunks);
  const gotSha = await sha256Hex(full);
  if(gotSha !== expectedSha) throw new Error("SHA mismatch (krivi ili oštećeni chunkovi).");

  const codeText = new TextDecoder().decode(full);
  const blobUrl = URL.createObjectURL(new Blob([codeText],{type:"text/javascript"}));
  const mod = await import(/* @vite-ignore */ blobUrl);
  if(typeof mod.init !== "function") throw new Error("On-chain modul nema export init().");
  await mod.init({ mountId });
  return mod;
}

async function uploadJsBundle({updaterPk,bundleText,name,version,chunkSize=600}){
  const bytes=enc.encode(bundleText);
  const h=await sha256Hex(bytes);

  const chunks=chunkBytes(bytes,chunkSize);
  const total=chunks.length;
  const chunkPostHashes=[];
  const uploadId=(crypto.randomUUID&&crypto.randomUUID())||String(Date.now());

  const needed=total+2;
  const has=identity.hasPermissions({TransactionCountLimitMap:{SUBMIT_POST:needed}});
  if(!has) await identity.requestPermissions({TransactionCountLimitMap:{SUBMIT_POST:needed}});

  for(let i=0;i<total;i++){
    const b64=toBase64(chunks[i]);
    const res=await submitPost({
      UpdaterPublicKeyBase58Check:updaterPk,
      BodyObj:{Body:`JS_CHUNK v1 ${i+1}/${total} (u:${uploadId})`,ImageURLs:[],VideoURLs:[]},
      PostExtraData:{a:"jsb",t:"c",v:"1",u:uploadId,i:String(i),n:String(total),h,d:b64},
    });
    let postHashHex=extractPostHashHex(res);
    if(!postHashHex) postHashHex=await waitForUploadedPostHash({updaterPk,uploadId,t:"c",i});
    chunkPostHashes.push(postHashHex);
  }

  const manifestBody=`JS_BUNDLE_MANIFEST v1
name: ${name}
version: ${version}
sha256: ${h}
uploadId: ${uploadId}
chunks:
${chunkPostHashes.join("\n")}
`;

  const mRes=await submitPost({
    UpdaterPublicKeyBase58Check:updaterPk,
    BodyObj:{Body:manifestBody,ImageURLs:[],VideoURLs:[]},
    PostExtraData:{a:"jsb",t:"m",v:"1",u:uploadId,name,ver:version,h,cs:String(chunkSize)},
  });
  let manifestHash=extractPostHashHex(mRes);
  if(!manifestHash) manifestHash=await waitForUploadedPostHash({updaterPk,uploadId,t:"m"});

  return {manifestHash,sha256:h,totalChunks:total,uploadId};
}

// UI
document.querySelector("#app").innerHTML = `
<div style="max-width:900px;margin:24px auto;font-family:system-ui;">
  <h2>DeSo On-chain JS (upload + run)</h2>

  <div style="display:flex;gap:12px;flex-wrap:wrap;margin:12px 0;">
    <button id="login">Login (Identity)</button>
    <button id="logout">Logout</button>
    <div id="who" style="padding:8px 10px;background:#f7f7f7;border-radius:10px;">Not logged in</div>
  </div>

  <hr/>

  <h3>1) Upload on-chain JS (admin)</h3>
  <p>U textarea zalijepi sadržaj <b>src/onchain-app.js</b>, klikni Upload → dobit ćeš manifest hash.</p>
  <input id="name" placeholder="name (npr. my-onchain-app)" style="width:100%;padding:10px;margin:6px 0;border-radius:10px;border:1px solid #ddd;" />
  <input id="ver" placeholder="version (npr. 2026-01-24.1)" style="width:100%;padding:10px;margin:6px 0;border-radius:10px;border:1px solid #ddd;" />
  <textarea id="code" rows="10" placeholder="PASTE src/onchain-app.js here..." style="width:100%;padding:10px;border-radius:10px;border:1px solid #ddd;"></textarea>
  <button id="upload" style="margin-top:8px;">Upload JS to DeSo</button>
  <div id="uploadOut" style="margin-top:8px;white-space:pre-wrap;"></div>

  <hr/>

  <h3>2) Run on-chain JS</h3>
  <input id="manifest" placeholder="manifest PostHashHex..." style="width:100%;padding:10px;border-radius:10px;border:1px solid #ddd;" />
  <input id="owner" placeholder="expected owner public key (optional, recommended)" style="width:100%;padding:10px;margin-top:6px;border-radius:10px;border:1px solid #ddd;" />
  <button id="run" style="margin-top:8px;">Load & Run</button>
  <div id="runOut" style="margin-top:8px;white-space:pre-wrap;"></div>

  <hr/>
  <h3>On-chain app mount</h3>
  <div id="onchain-root"></div>
</div>
`;

let currentUser=null;

configure({
  appName:"Launcher (OnChain JS Demo)",
  spendingLimitOptions:{GlobalDESOLimit:2*1e9,TransactionCountLimitMap:{SUBMIT_POST:300}},
});

identity.subscribe((state)=>{
  currentUser=state?.currentUser||null;
  document.getElementById("who").textContent=currentUser?.publicKey?`Logged in: ${currentUser.publicKey}`:"Not logged in";
});

document.getElementById("login").onclick=async()=>{ try{await identity.login();}catch(e){alert(e?.message||e);} };
document.getElementById("logout").onclick=async()=>{ try{await identity.logout();}catch(e){alert(e?.message||e);} };

document.getElementById("upload").onclick=async()=>{
  const out=document.getElementById("uploadOut");
  out.textContent="";
  try{
    if(!currentUser?.publicKey) throw new Error("Login prvo (admin account).");
    const name=document.getElementById("name").value.trim()||"my-onchain-app";
    const ver=document.getElementById("ver").value.trim()||new Date().toISOString();
    const code=document.getElementById("code").value;
    if(!code.trim()) throw new Error("Nema koda u textarea.");

    const res=await uploadJsBundle({updaterPk:currentUser.publicKey,bundleText:code,name,version:ver,chunkSize:600});
    out.textContent=`UPLOAD OK\nmanifestHash: ${res.manifestHash}\nsha256: ${res.sha256}\nchunks: ${res.totalChunks}\nuploadId: ${res.uploadId}`;
  }catch(e){
    console.error(e);
    out.textContent="UPLOAD ERROR: "+(e?.message||String(e));
  }
};

document.getElementById("run").onclick=async()=>{
  const out=document.getElementById("runOut");
  out.textContent="";
  try{
    const manifestHash=document.getElementById("manifest").value.trim();
    if(!manifestHash) throw new Error("Unesi manifest hash.");
    const expectedOwnerPk=document.getElementById("owner").value.trim()||undefined;

    document.getElementById("onchain-root").innerHTML="";
    await loadAndRunBundle({manifestHash,expectedOwnerPk,mountId:"onchain-root"});
    out.textContent="RUN OK";
  }catch(e){
    console.error(e);
    out.textContent="RUN ERROR: "+(e?.message||String(e));
  }
};
