/* Eleve Creators CRM · Accounts: cambiar el nombre de una cuenta (doble clic) y cerrar la ficha al hacer clic fuera.
   Se carga antes del script principal; usa sus funciones al ejecutarse. */
/* aplica en local lo mismo que la función account_rename hace en el servidor (así se ve al momento, sin esperar a la sincronización) */
function accRenameLocal(id,res){const cur=S.d.accounts.get(id);if(!cur)return;const o=String(res.old_key).toLowerCase(),nw=res.new_key,pre=res.old_prefix;const hit=l=>String(l).toLowerCase()===o||String(l).startsWith(pre);
  S.d.accounts.set(id,{...cur,...(res.account||{}),id});if(res.old_key===nw)return;
  [['content','accounts'],['variations','accounts'],['actions','account']].forEach(([c,k])=>rows(c).forEach(r=>{if((r.model||null)===(cur.model||null)&&Array.isArray(r[k])&&r[k].some(hit))S.d[c].set(r.id,{...r,[k]:r[k].map(l=>hit(l)?nw:l)})}));
  VA_CACHE=new Map()}
async function accRename(id,name){const a=S.d.accounts.get(id);const nn=String(name||'').trim();if(!a||!nn)return false;if(nn===a.name)return true;
  if(!canEdit()||(typeof VIEW_AS!=='undefined'&&VIEW_AS)){toast('Solo un admin puede cambiar el nombre de una cuenta');return false}
  if(rows('accounts').some(x=>x.id!==id&&accKey(x).toLowerCase()===accKey({...a,name:nn}).toLowerCase())){toast('Ya hay otra cuenta de '+(a.platform||'esa red')+' con ese nombre',5000);return false}
  if(S.mode!=='sb'){patch('accounts',id,{name:nn});return true}
  toast('Cambiando el nombre…',15000);const {data,error}=await S.sb.rpc('account_rename',{p_id:String(id),p_name:nn});
  if(error||!data){toast('No se pudo cambiar el nombre: '+((error&&error.message)||'error'),6000);return false}
  const lk=data.account&&data.account.link;const same=lk&&lk===a.link;accRenameLocal(id,data);rerender();
  toast('Nombre cambiado a '+nn+(same?'. El link de la cuenta no ha cambiado: actualízalo si el usuario también es otro.':''),same?7000:3500);return true}
function accNameEdit(anchor,id){const a=S.d.accounts.get(id);if(!a)return;if(!canEdit())return toast('Solo un admin puede cambiar el nombre de una cuenta');let busy=false;
  const inp=h('input',{value:a.name||'',maxlength:'80','aria-label':'Nombre de la cuenta',style:'width:100%;min-width:240px',onkeydown:e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();save()}else if(e.key==='Escape'){e.preventDefault();closePop()}}});
  const ok=h('button',{type:'button',class:'btn-acc',onclick:()=>save()},'Guardar');
  async function save(){if(busy)return;if(!inp.value.trim())return toast('Escribe un nombre');busy=true;ok.disabled=true;inp.disabled=true;const r=await accRename(id,inp.value);busy=false;if(r)closePop();else{ok.disabled=false;inp.disabled=false;inp.focus()}}
  pop(anchor,h('div',{style:'padding:10px;display:grid;gap:8px'},h('b',null,'Nombre de la cuenta'),inp,h('div',{style:'display:flex;gap:8px;justify-content:flex-end'},h('button',{type:'button',onclick:()=>closePop()},'Cancelar'),ok)));inp.focus();inp.select()}
/* en la tabla: un clic abre la ficha (con una pausa mínima) y dos clics cambian el nombre */
let accClkT=0;
function accNameClick(e,id,open){clearTimeout(accClkT);if(!canEdit())return open();if(e.detail>1)return;accClkT=setTimeout(open,260)}
function accNameDbl(e,id){if(!canEdit())return;e.preventDefault();e.stopPropagation();clearTimeout(accClkT);const el=e.currentTarget;accNameEdit(el,id)}
/* clic fuera de la ficha → se cierra. No cuenta si hay algo abierto encima (desplegable, ventana, visor) ni si se pulsa otra cuenta (cambia a esa) */
let accOut=false;
window.addEventListener('pointerdown',e=>{const d=document.getElementById('accdr');const t=e.target;accOut=!!d&&e.button===0&&t instanceof Element&&!d.contains(t)&&!popEl&&!longEl&&!lbox&&!document.getElementById('modal').classList.contains('on')&&!t.closest('.pop,#modal,.lbox,#toast,#appupd,#vabar,.acc-open,.lv[data-c="accounts"] [aria-label="Expand record"]')},true);
window.addEventListener('click',e=>{if(!accOut)return;accOut=false;const d=document.getElementById('accdr');if(!d||(e.target instanceof Element&&d.contains(e.target)))return;
  const c=d.querySelector('.fc-foot input');if(c&&c.value.trim()){toast('Tienes un comentario sin enviar: pulsa Enter para guardarlo o la ✕ para cerrar sin él.',5000);return}closeAccDrawer()},true);
