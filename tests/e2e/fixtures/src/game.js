(function(){var host=new URLSearchParams(location.search).get('host')||'*',nonce='',seq=0,pending={};
function post(type,payload){parent.postMessage({protocol:'h5p',v:1,nonce:nonce,seq:++seq,type:type,payload:payload},host);}
function ask(op,key,value){return new Promise(function(res,rej){var id=seq+1;pending[id]={res:res,rej:rej};var p={requestId:id,op:op};if(key!==undefined)p.key=key;if(value!==undefined)p.value=value;post('GAME_REQUEST',p);});}
var out=function(id,t){var e=document.getElementById(id);if(e)e.textContent=t;};
addEventListener('message',function(e){var m=e.data;if(!m||m.protocol!=='h5p')return;
 if(m.type==='HOST_INIT'){nonce=m.payload.sessionNonce;seq=0;post('GAME_READY',{capabilities:['pause','score','identity','data']});
  if(m.payload.sessionNonce.indexOf('cert')===0)return;
  ask('identity').then(function(r){out('who','Player '+r.playerId);return ask('data.set','visits',1);}).then(function(){return ask('data.get','visits');}).then(function(v){out('data','Saved value '+v);}).catch(function(err){out('who','Error '+err.message);});}
 if(m.type==='HOST_RESPONSE'){var p=pending[m.payload.requestId];if(!p)return;delete pending[m.payload.requestId];m.payload.ok?p.res(m.payload.result):p.rej(new Error(m.payload.error));}});
document.getElementById('t').textContent='Tap Tap';})();
