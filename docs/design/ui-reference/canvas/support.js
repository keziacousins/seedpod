// A small viewer for the reference screens. It stands in for the design canvas, so the .dc.html files open
// without it. It covers only what these files use. Do not build on it. See ../../ui.md.
class DCLogic{constructor(p){this.props=p||{}}setState(o){this.state={...this.state,...(typeof o==='function'?o(this.state):o)};window.__r()}forceUpdate(){window.__r()}}
const cache={};const T=['table','thead','tbody','tr','th','td'];
async function load(n){if(cache[n])return;const src=await (await fetch(n+'.dc.html')).text();let b=src.match(/<x-dc>([\s\S]*)<\/x-dc>/)[1];b=b.replace(/<helmet>[\s\S]*?<\/helmet>/,(h)=>{document.head.insertAdjacentHTML('beforeend',h.replace(/<\/?helmet>/g,''));return''});b=b.replace(/<(\/?)(table|thead|tbody|tr|th|td)(?=[\s>])/g,'<$1x-$2').replace(/<(sc-for|sc-if|dc-import)/g,'<$1');
// svg children can't hold sc-* but ours do not
const js=src.match(/data-dc-script[^>]*>\n([\s\S]*?)<\/script>/)[1];const doc=new DOMParser().parseFromString('<body>'+b+'</body>','text/html');cache[n]={dom:doc.body,cls:new Function('DCLogic',js+';return Component')(DCLogic)};for(const m of b.matchAll(/dc-import name="(\w+)"/g))await load(m[1]);}
const get=(sc,p)=>{p=p.trim();if(p==='true')return true;if(p==='false')return false;return p.split('.').reduce((o,k)=>o==null?undefined:o[k],sc)};
const val=(s,sc)=>{const m=s.match(/^\s*\{\{([^}]*)\}\}\s*$/);if(m)return get(sc,m[1]);return s.replace(/\{\{([^}]*)\}\}/g,(_,p)=>{const v=get(sc,p);if(v===undefined)console.error('hole undefined',p);return v??''})};
const inst={};
function kids(src,sc,out,path){[...src.childNodes].forEach((n,i)=>node(n,sc,out,path+'.'+i))}
function node(n,sc,out,path){if(n.nodeType===3){const v=val(n.data,sc);out.append(v==null||v===false||v===true?'':String(v));return}if(n.nodeType!==1)return;const t=n.localName;
if(t==='sc-if'){if(val(n.getAttribute('value'),sc))kids(n,sc,out,path);return}
if(t==='sc-for'){const l=val(n.getAttribute('list'),sc);if(!Array.isArray(l))return console.error('not list',n.getAttribute('list'));l.forEach((x,i)=>kids(n,{...sc,[n.getAttribute('as')]:x,$index:i},out,path+'#'+i));return}
if(t==='dc-import'){const p={};for(const a of n.attributes)if(a.name!=='name'&&!a.name.startsWith('hint'))p[a.name.replace(/-(\w)/g,(_,c)=>c.toUpperCase())]=val(a.value,sc);const d=document.createElement('div');out.append(d);comp(n.getAttribute('name'),p,d,path);return}
const e=n.namespaceURI.includes('svg')?document.createElementNS(n.namespaceURI,n.tagName):document.createElement(t.replace(/^x-(?=t)/,''));
for(const a of n.attributes){const v=val(a.value,sc);if(/^on/.test(a.name)){if(v)e.addEventListener(a.name.slice(2)==='change'&&t==='input'&&!['checkbox','radio'].includes(String(val(n.getAttribute('type')||'',sc)))?'x':a.name.slice(2),v)}else if(v!==undefined&&v!==false&&v!==null)e.setAttribute(a.name,v===true&&a.name!=='aria-pressed'?'':v)}
kids(n,sc,e,path);if(t==='select')e.value=val(n.getAttribute('value')||'',sc);out.append(e)}
function comp(name,props,out,path){const c=cache[name];let k=inst[path]||(inst[path]=new c.cls(props));k.props=props;kids(c.dom,k.renderVals(),out,path+name)}
addEventListener('DOMContentLoaded',async()=>{document.head.insertAdjacentHTML('beforeend','<style>.sp-panel{animation:none!important}</style>');const n=location.pathname.split('/').pop().replace('.dc.html','');await load(n);document.body.innerHTML='<div id=r></div>';window.__r=()=>{r.innerHTML='';comp(n,Object.fromEntries(new URLSearchParams(location.search)),r,'root')};__r()});
