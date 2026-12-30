/* Eleve Creators CRM · app de la modelo → «Acceso cuentas». Se carga antes del script principal.
   Solo aparece si la ficha de la modelo tiene acc_codes=true. El código 2FA lo calcula el servidor (función model_account_codes):
   aquí nunca llega la clave, solo el nombre de la cuenta y el código de 6 cifras válido en ese momento. */
const MAC={m:null,at:0,left:0,accounts:null,err:null,busy:false,timer:null};
const macLeft=()=>Math.max(0,Math.ceil(MAC.left-(Date.now()-MAC.at)/1000));
async function macLoad(m){if(MAC.busy)return;MAC.busy=true;
  try{if(!S.sb){const l=30-Math.floor(Date.now()/1000)%30;Object.assign(MAC,{m:m.id,at:Date.now(),left:l,err:null,accounts:[{id:'demo',name:'cuenta_de_prueba',code:String(100000+Math.floor(Date.now()/30000)%900000)}]})}
    else{const {data,error}=await S.sb.rpc('model_account_codes',{p_model:S.role==='model'?null:m.id});if(error)throw error;Object.assign(MAC,{m:m.id,at:Date.now(),left:+data.left||30,accounts:data.accounts||[],err:null})}}
  catch(e){MAC.err=/Sin acceso|42501/.test(String(e.message||e.code||''))?'Este apartado no está activado para tu cuenta.':'No se pudieron cargar los códigos. Revisa tu conexión.';MAC.at=Date.now();MAC.left=5}
  finally{MAC.busy=false}}
function maAccess(w,m){clearInterval(MAC.timer);const box=h('div',{role:'region','aria-label':'Códigos de acceso',style:'display:flex;flex-direction:column;gap:10px;margin-top:14px'});
  w.append(h('p',{style:'margin:14px 2px 0;opacity:.75;font-size:14px;line-height:1.4'},'Cuando Instagram te pida el código de seguridad al entrar en una cuenta, cópialo de aquí y pégalo. Cada código dura 30 segundos y se renueva solo.'),box);
  const fresh=()=>MAC.m===m.id&&MAC.accounts&&macLeft()>0;
  const draw=()=>{if(MAC.m!==m.id||(!MAC.accounts&&!MAC.err)){box.replaceChildren(h('div',{class:'ma-empty'},'Cargando códigos…'));return}
    if(MAC.err&&!MAC.accounts){box.replaceChildren(h('div',{class:'ma-empty',role:'alert'},MAC.err));return}
    if(!MAC.accounts.length){box.replaceChildren(h('div',{class:'ma-empty'},'Todavía no hay ninguna cuenta con código. Pídeselo a tu agencia.'));return}
    const left=macLeft(),ok=left>0;
    box.replaceChildren(...MAC.accounts.map(a=>{const code=String(a.code||'');
      return h('div',{class:'ma-row',style:'cursor:default;gap:12px'},
        h('span',{'aria-hidden':'true',style:'flex:none;width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:linear-gradient(45deg,#f9ce34,#ee2a7b 50%,#6228d7)'},macIg()),
        h('div',{style:'min-width:0;flex:1'},h('div',{style:'font-size:13px;font-weight:600;opacity:.7;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'},'@'+a.name),
          h('div',{'aria-label':'Código de '+a.name,style:'font:700 24px/1.25 ui-monospace,Menlo,monospace;letter-spacing:.06em;opacity:'+(ok?1:.35)},code.slice(0,3)+' '+code.slice(3)),
          h('div',{style:'font-size:12px;font-weight:500;opacity:.6'},ok?'Se renueva en '+left+' s':'Renovando…')),
        h('button',{type:'button',class:'ma-btn',disabled:!ok,'aria-label':'Copiar el código de '+a.name,style:'flex:none;width:auto;padding:10px 14px;margin:0',onclick:()=>copyText(code,'Código copiado. Pégalo en Instagram')},'Copiar'))}))};
  const tick=()=>{if(!document.body.contains(box)){clearInterval(MAC.timer);return}if(!fresh()&&!MAC.busy)macLoad(m).then(()=>{if(document.body.contains(box))draw()});draw()};
  tick();MAC.timer=setInterval(tick,1000)}
function macIg(){const s=document.createElementNS('http://www.w3.org/2000/svg','svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('width','22');s.setAttribute('height','22');s.setAttribute('fill','none');s.setAttribute('stroke','#fff');s.setAttribute('stroke-width','2');
  s.innerHTML='<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="#fff" stroke="none"/>';return s}
