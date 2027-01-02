/* Eleve Creators CRM · Cuentas para el account manager. Se carga antes del script principal.
   El account manager puede: ver (solo lectura) las cuentas de las modelos a su cargo, dar de alta cuentas nuevas y dejar o
   actualizar credenciales «a ciegas». Nunca lee credenciales: la tabla account_secrets sigue siendo solo del admin.
   Todo pasa por funciones de la base de datos (mgr_account_create, mgr_account_secrets_set, mgr_accounts_info), que son
   las que de verdad imponen los permisos; esto es solo la pantalla. */
const MGA={info:null,at:0,busy:false,err:null,all:false,localHas:{}};
const MGA_F=[['login','Usuario de acceso','text','El usuario o email con el que se entra'],['password','Contraseña de la cuenta','secret',''],['email','Email vinculado','text',''],['email_password','Contraseña del email','secret',''],
  ['phone','Teléfono vinculado','text',''],['twofa','Método 2FA','select',''],['totp','Clave 2FA (app autenticadora)','secret','La clave larga que da la red social al activar el 2FA, no el código de 6 cifras'],
  ['backup_codes','Códigos de respaldo','long',''],['recovery','Email / teléfono de recuperación','text',''],['notes','Notas de acceso','long','Cualquier cosa que haga falta saber para entrar']];
const MGA_SHORT={login:'usuario',password:'contraseña',email:'email',email_password:'contraseña email',phone:'teléfono',twofa:'método 2FA',totp:'clave 2FA',backup_codes:'códigos',recovery:'recuperación',birthday:'nacimiento',device:'dispositivo',notes:'notas'};
const MGA_PLATS=['Instagram','TikTok','YouTube','Twitter','Threads','Facebook Page'];
const mgrModelIds=()=>(MGA.info&&MGA.info.models)||[];
/* modelo que mira el account manager en el Pipeline (solo entre las suyas) */
function mgrModel(){const ids=mgrModelIds();const id=ids.includes(st.model)?st.model:ids[0];return (id&&S.d.models.get(id))||null}
async function mgaLoad(force){if(MGA.busy||(!force&&MGA.info&&Date.now()-MGA.at<120000))return;MGA.busy=true;
  try{if(!S.sb)MGA.info={models:rows('models').map(m=>m.id),has:{...MGA.localHas}};else{const {data,error}=await S.sb.rpc('mgr_accounts_info');if(error)throw error;MGA.info=data||{models:[],has:{}}}MGA.err=null}
  catch(e){MGA.err='No se pudieron cargar tus cuentas. Recarga la página.';if(!MGA.info)MGA.info={models:[],has:{}}}
  finally{MGA.busy=false;MGA.at=Date.now();rerender()}}
/* selector de modelo (solo las suyas) que encabeza el Pipeline del account manager */
function mgrModelBar(root){if(!MGA.info){mgaLoad();return}const ids=mgrModelIds();if(ids.length<2)return;const cur=mgrModel();
  root.append(h('div',{class:'seg',role:'group','aria-label':'Modelo',style:'margin-bottom:10px'},ids.map(id=>{const m=S.d.models.get(id);return m?h('button',{type:'button',class:cur&&cur.id===id?'on':'','aria-pressed':String(!!cur&&cur.id===id),onclick:()=>{st.model=id;rerender()}},m.name):null})))}
/* de lo que escribe (link o usuario) saca plataforma y usuario */
function mgaParse(txt,plat){let t=String(txt||'').trim();if(!t)return {user:'',platform:plat||''};
  if(/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}\//i.test(t)||/^https?:\/\//i.test(t)){const u=/^https?:\/\//i.test(t)?t:'https://'+t;const x=accFromLink(u);if(x&&x.user)return {user:x.user,platform:x.platform,link:u.replace(/[?#].*$/,''),fromLink:true};if(x)return {user:'',platform:x.platform,badLink:true};return {user:'',platform:plat||'',badLink:true}}
  return {user:t.replace(/^@/,'').trim(),platform:plat||''}}
function mgaFields(has,upd){const vals={};const L=MGA_F.map(([k,l,t,hint])=>{const id='mga-'+k;let inp;
    if(t==='select')inp=h('select',{id,onchange:e=>{vals[k]=e.target.value}},h('option',{value:''},upd?'(no cambiar)':'—'),TWOFA.map(o=>h('option',{value:o},o)));
    else if(t==='long')inp=h('textarea',{id,rows:2,autocomplete:'off',placeholder:upd?'Dejar vacío para no cambiar':'',oninput:e=>{vals[k]=e.target.value}});
    else{inp=h('input',{id,type:t==='secret'?'password':'text',autocomplete:t==='secret'?'new-password':'off',autocapitalize:'off',spellcheck:'false',placeholder:upd?'Dejar vacío para no cambiar':'',oninput:e=>{vals[k]=e.target.value}})}
    const eye=t==='secret'?h('button',{type:'button',class:'plain','aria-label':'Mostrar u ocultar '+l,title:'Mostrar / ocultar lo que estás escribiendo',onclick:()=>{inp.type=inp.type==='password'?'text':'password'}},'👁'):null;
    return h('div',{style:'margin-bottom:10px'},h('label',{for:id,style:'display:flex;gap:8px;align-items:baseline;font-size:12px;font-weight:600;margin-bottom:3px'},h('span',null,l),has&&has.includes(k)?h('span',{class:'chip g',style:'font-weight:500'},'✓ ya guardado'):null),
      h('div',{style:'display:flex;gap:6px;align-items:center'},h('div',{style:'flex:1'},inp),eye),hint?h('div',{class:'muted',style:'font-size:11px;margin-top:2px'},hint):null)});
  return {nodes:L,vals}}
const mgaClean=v=>{const o={};Object.entries(v).forEach(([k,x])=>{x=String(x||'').trim();if(x)o[k]=x});return o};
/* ＋ Añadir cuenta */
function mgrAccDlg(){const ids=mgrModelIds();if(!ids.length)return toast('No tienes modelos a tu cargo. Avisa al admin.',6000);
  const selM=h('select',{id:'mga-model'},ids.map(id=>{const m=S.d.models.get(id);return h('option',{value:id},m?m.name:id)}));
  const inp=h('input',{id:'mga-acc',type:'text',autocomplete:'off',autocapitalize:'off',spellcheck:'false',placeholder:'https://www.instagram.com/usuario  ·  o solo el usuario',oninput:()=>draw()});
  const selP=h('select',{id:'mga-plat',onchange:()=>draw()},h('option',{value:''},'Elige plataforma'),MGA_PLATS.map(p=>h('option',{value:p},p)));
  const prev=h('div',{role:'status',style:'margin:8px 0 14px;padding:8px 10px;border:1px dashed var(--line);font-size:13px'});
  const F=mgaFields(null,false);const ok=h('button',{type:'button',class:'btn-acc',onclick:()=>save()},'Guardar cuenta');
  const cur=()=>mgaParse(inp.value,selP.value);
  const draw=()=>{const x=cur();if(x.fromLink){selP.value=MGA_PLATS.includes(x.platform)?x.platform:'';selP.disabled=true}else selP.disabled=false;
    const link=x.link||(x.user&&x.platform&&typeof accHandleLink==='function'?accHandleLink(x.user,x.platform):null);
    prev.replaceChildren(...(x.badLink?[h('span',{style:'color:#e5484d'},'Ese link no es de un perfil. Pega el link del perfil de la cuenta o escribe solo el usuario.')]
      :!x.user?[h('span',{class:'muted'},'Aquí verás la cuenta que se va a crear.')]
      :!x.platform?[h('span',{class:'muted'},'Elige la plataforma de @'+x.user+'.')]
      :[h('span',{class:'muted'},'Se creará: '),platIcon(x.platform),' ',h('b',null,x.user),h('span',{class:'muted'},' · '+x.platform+(link?' · '+link.replace(/^https?:\/\/(www\.)?/,''):' · el link se rellena solo'))]))};
  const save=async()=>{const x=cur();if(x.badLink||!x.user)return toast('Pega el link del perfil o escribe el usuario de la cuenta.',5000);if(!x.platform)return toast('Elige la plataforma.',4000);
    const sec=mgaClean(F.vals);if(!sec.login&&!sec.password&&!confirm('No has escrito usuario ni contraseña. ¿Guardar la cuenta sin credenciales?'))return;
    ok.disabled=true;ok.textContent='Guardando…';
    try{let id;if(!S.sb){id=uid();put('accounts',id,{id,model:selM.value,name:x.user,platform:x.platform,link:x.link||null,status:'Warming Up',daily_posts:0,mgr_new:true,created_by:'Tú',created_at:today()},true);MGA.localHas[id]=Object.keys(sec)}
      else{const {data,error}=await S.sb.rpc('mgr_account_create',{p_model:selM.value,p_platform:x.platform,p_name:x.user,p_link:x.link||null,p_secrets:sec});if(error)throw error;id=data&&data.id;if(id)try{await refetchRow('accounts',id)}catch(e){}}
      closeModal();toast('Cuenta añadida. Las credenciales ya solo las ve el admin.',6000);MGA.info=null;mgaLoad(true)}
    catch(e){ok.disabled=false;ok.textContent='Guardar cuenta';toast(String((e&&e.message)||'No se pudo guardar.').replace(/^.*?:\s*/,m=>/POSTING|ERROR/i.test(m)?'':m),8000)}};
  draw();
  openModal(h('div',{class:'dlg',role:'dialog','aria-label':'Añadir cuenta'},h('h3',{style:'margin:0 0 4px'},'＋ Añadir cuenta'),
    h('p',{class:'muted',style:'margin:0 0 14px;font-size:13px'},'La cuenta se crea en «Warming Up» y sin publicaciones diarias. El admin la revisa y la activa.'),
    h('div',{style:'display:grid;grid-template-columns:1fr 2fr 1fr;gap:10px;align-items:end'},
      h('div',null,h('label',{for:'mga-model',style:'display:block;font-size:12px;font-weight:600;margin-bottom:3px'},'1 · Modelo'),selM),
      h('div',null,h('label',{for:'mga-acc',style:'display:block;font-size:12px;font-weight:600;margin-bottom:3px'},'2 · Link o usuario de la cuenta'),inp),
      h('div',null,h('label',{for:'mga-plat',style:'display:block;font-size:12px;font-weight:600;margin-bottom:3px'},'Plataforma'),selP)),prev,
    h('div',{style:'font-size:12px;font-weight:700;letter-spacing:.05em;margin-bottom:8px'},'3 · CREDENCIALES'),
    h('div',{class:'hint',style:'margin-bottom:12px;font-size:12px'},'🔒 Al guardar dejan de verse: solo el admin puede leerlas. Rellena las que tengas; las demás las puedes añadir luego con «Actualizar credenciales».'),
    h('div',{style:'display:grid;grid-template-columns:1fr 1fr;gap:0 16px'},F.nodes),
    h('div',{style:'display:flex;gap:8px;justify-content:flex-end;margin-top:8px'},h('button',{type:'button',onclick:closeModal},'Cancelar'),ok)))}
/* 🔑 Actualizar credenciales (sin ver las que hay) */
function mgrCredDlg(id){const a=S.d.accounts.get(id);if(!a)return;const has=(MGA.info&&MGA.info.has&&MGA.info.has[id])||[];const F=mgaFields(has,true);
  const ok=h('button',{type:'button',class:'btn-acc',onclick:async()=>{const sec=mgaClean(F.vals);if(!Object.keys(sec).length)return toast('No has escrito ningún dato.',4000);ok.disabled=true;ok.textContent='Guardando…';
    try{if(!S.sb)MGA.localHas[id]=[...new Set([...(MGA.localHas[id]||[]),...Object.keys(sec)])];else{const {error}=await S.sb.rpc('mgr_account_secrets_set',{p_account:id,p_secrets:sec});if(error)throw error}
      closeModal();toast('Credenciales guardadas. Ya solo las ve el admin.',6000);MGA.info=null;mgaLoad(true)}
    catch(e){ok.disabled=false;ok.textContent='Guardar credenciales';toast(String((e&&e.message)||'No se pudo guardar.'),8000)}}},'Guardar credenciales');
  openModal(h('div',{class:'dlg',role:'dialog','aria-label':'Actualizar credenciales'},h('h3',{style:'margin:0 0 4px;display:flex;gap:8px;align-items:center'},'🔑 Actualizar credenciales · ',platIcon(a.platform),a.name),
    h('div',{class:'hint',style:'margin:8px 0 12px;font-size:12px'},'🔒 No se muestran las credenciales guardadas. Escribe solo lo que ha cambiado o lo que faltaba: lo que dejes vacío se queda como estaba.'),
    h('div',{style:'display:grid;grid-template-columns:1fr 1fr;gap:0 16px'},F.nodes),
    h('div',{style:'display:flex;gap:8px;justify-content:flex-end;margin-top:8px'},h('button',{type:'button',onclick:closeModal},'Cancelar'),ok)))}
/* pantalla «Cuentas» del account manager: solo lectura + los dos botones */
function mgrAccountsView(root){if(!MGA.info){mgaLoad();root.append(h('div',{class:'empty',role:'status'},'Cargando tus cuentas…'));return}
  const ids=mgrModelIds();const has=MGA.info.has||{};
  root.append(h('div',{class:'toolbar',style:'gap:10px;flex-wrap:wrap'},h('button',{type:'button',class:'btn-acc',onclick:mgrAccDlg},'＋ Añadir cuenta'),
    h('label',{style:'display:flex;gap:6px;align-items:center;font-size:13px'},h('input',{type:'checkbox',style:'width:auto',checked:MGA.all,onchange:e=>{MGA.all=e.target.checked;rerender()}}),'Ver también las desactivadas'),
    h('span',{style:'flex:1'}),h('span',{class:'muted',style:'font-size:12px'},'Solo lectura · las credenciales no se muestran')));
  if(MGA.err)root.append(h('div',{class:'empty',role:'alert'},MGA.err));
  if(!ids.length){root.append(h('div',{class:'empty'},'No tienes modelos a tu cargo. Avisa al admin.'));return}
  ids.forEach(mid=>{const m=S.d.models.get(mid);const L=rows('accounts').filter(a=>a.model===mid&&(MGA.all||a.status!=='Disabled')).sort((a,b)=>String(a.platform||'').localeCompare(String(b.platform||''))||String(a.name||'').localeCompare(String(b.name||'')));
    root.append(h('h3',{style:'margin:18px 0 8px;font-size:15px'},(m?m.name:mid)+' · '+L.length+' cuentas'));
    if(!L.length){root.append(h('div',{class:'muted',style:'margin-bottom:8px'},'Todavía no hay cuentas.'));return}
    root.append(h('table',{class:'simple'},h('thead',null,h('tr',null,['Cuenta','Link','Estado','Credenciales guardadas',''].map(x=>h('th',null,x)))),h('tbody',null,L.map(a=>{const hk=(has[a.id]||[]).filter(k=>MGA_SHORT[k]);
      return h('tr',{'data-id':a.id},h('td',null,h('span',{style:'display:inline-flex;gap:8px;align-items:center;font-weight:600'},platIcon(a.platform),a.name||'(sin nombre)',a.mgr_new?h('span',{class:'chip g',title:'Añadida por '+(a.created_by||'')+' · pendiente de que el admin la revise'},'🆕 pendiente de revisar'):null)),
        h('td',null,a.link?h('a',{href:a.link,target:'_blank',rel:'noopener'},a.link.replace(/^https?:\/\/(www\.)?/,'')):'—'),h('td',null,chip(a.status,'account_status')||'—'),
        h('td',{style:'font-size:12px'},hk.length?hk.map(k=>MGA_SHORT[k]).join(' · '):h('span',{style:'color:#e5484d;font-weight:600'},'Sin credenciales')),
        h('td',{style:'white-space:nowrap;width:1%'},h('button',{type:'button',style:'white-space:nowrap',onclick:()=>mgrCredDlg(a.id)},'🔑 Actualizar credenciales')))}))))})}
/* para el admin: aviso en la lista de Accounts de lo que ha añadido o actualizado un account manager */
function mgaFlag(a){if(!a||!(a.mgr_new||a.cred_new)||S.role!=='admin')return null;const t=a.mgr_new?'🆕 nueva':'🔑 credenciales';
  return h('button',{type:'button',class:'chip',style:'border:none;cursor:pointer;background:#fcb400;color:#111;font-weight:700',title:'Clic para ver el aviso y marcarla como revisada',onclick:e=>{e.stopPropagation();
    pop(e.currentTarget,[h('div',{style:'padding:8px 10px;max-width:300px;font-size:13px'},a.mgr_new?['Añadida por ',h('b',null,a.created_by||'un account manager'),' el '+(a.created_at||'')+'. Nace en «Warming Up» y con 0 publicaciones al día.']:null,
        a.cred_new?h('div',{style:'margin-top:'+(a.mgr_new?'6px':'0')},['Credenciales actualizadas por ',h('b',null,a.cred_by||''),' el '+(a.cred_at||'')+'. Están en 🔐 de la ficha.']):null),
      h('div',{class:'opt',onclick:()=>{const cur={...(S.d.accounts.get(a.id)||a)};delete cur.mgr_new;delete cur.cred_new;put('accounts',a.id,cur);closePop();toast('Marcada como revisada')}},'✓ Marcar como revisada')])},ondblclick:e=>e.stopPropagation()},t)}
