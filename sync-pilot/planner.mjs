// Pure preview only. No credentials, storage or network adapters.
const states = new Set(['present', 'personal', 'sick', 'absent']);
const fields = {
  attendance:['student','classId','date','status'],
  makeup:['leaveId','date','completed'],
  receipt:['student','classId','date','feeMonth','amountCents','method']
};
const date = x => typeof x==='string' && /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const month = x => typeof x==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(x);
const id = x => typeof x==='string' && /^[a-zA-Z0-9_-]{1,90}$/.test(x);
const eq = (a,b) => JSON.stringify(a)===JSON.stringify(b);

function normalize(r){
  const order=fields[r?.kind];
  if(!Array.isArray(order) || !id(r.id)) throw new Error('Unrecognized record or missing stable ID');
  if(r.kind==='attendance' && (!id(r.student)||!id(r.classId)||!date(r.date)||!states.has(r.status)))
    throw new Error('Invalid attendance');
  if(r.kind==='makeup' && (!id(r.leaveId)||!date(r.date)||r.completed!==true))
    throw new Error('Only completed make-ups with an explicit original leave may sync');
  if(r.kind==='receipt' && (!id(r.student)||!id(r.classId)||!date(r.date)||!month(r.feeMonth)||
    !Number.isSafeInteger(r.amountCents)||r.amountCents<=0||!['fps','payme','cash','bank','other'].includes(r.method)))
    throw new Error('Receipt must have actual date, positive cents and confirmed method');
  return {kind:r.kind,id:r.id,...Object.fromEntries(order.map(k=>[k,r[k]]))};
}
function index(rows){
  if(!Array.isArray(rows)) throw new Error('Incomplete snapshot');
  const m=new Map(), semantic=new Set();
  for(const input of rows){
    const r=normalize(input);
    const key=r.kind+':'+r.id;
    const unique=r.kind==='attendance' ? JSON.stringify([r.student,r.classId,r.date]) :
      r.kind==='makeup' ? r.leaveId : r.id;
    if(m.has(key)||semantic.has(r.kind+':'+unique)) throw new Error('Duplicate identity or original leave');
    semantic.add(r.kind+':'+unique);m.set(key,r);
  }
  return m;
}

export function preview({baseline,sheets,website,complete}){
  if(complete!==true) throw new Error('Both source snapshots and baseline must be complete');
  const [b,s,w]=[baseline,sheets,website].map(index);
  // Also catch independently-created duplicate slots across sources; do not assume a match.
  const slots=new Map();
  for(const v of [b,s,w].flatMap(m=>Array.from(m.values()))){
    const slot=v.kind==='attendance'?JSON.stringify([v.student,v.classId,v.date]):
      v.kind==='makeup'?v.leaveId:null;
    if(slot===null)continue;
    const k=v.kind+':'+slot;
    if(!slots.has(k))slots.set(k,new Set());slots.get(k).add(v.kind+':'+v.id);
  }
  const clashes=new Set(Array.from(slots.values()).filter(v=>v.size>1).flatMap(v=>[...v]));
  const actions=[], conflicts=[];
  for(const key of Array.from(new Set([...b.keys(),...s.keys(),...w.keys()])).sort()){
    const prev=b.get(key)??null, sheet=s.get(key)??null, site=w.get(key)??null;
    const sample=prev??sheet??site;
    const changesIdentity=(x,y)=>x&&y&&x.kind==='attendance'&&(!eq([x.student,x.classId,x.date],[y.student,y.classId,y.date]));
    if(clashes.has(key)||changesIdentity(prev,sheet)||changesIdentity(prev,site)){
      conflicts.push({key,reason:'ambiguous_identity'});continue;
    }
    if(prev&&(!sheet||!site)){conflicts.push({key,reason:'missing_existing_record'});continue;}
    if(eq(sheet,site))continue;
    if(sample.kind==='makeup' && prev){conflicts.push({key,reason:'review_makeup_correction'});continue;}
    if(sample.kind==='receipt' && prev){conflicts.push({key,reason:'review_receipt_correction'});continue;}
    if(!eq(prev,sheet)&&!eq(prev,site)){conflicts.push({key,reason:'both_sides_changed'});continue;}
    const to=eq(prev,site)?'website':'sheets';
    const record=to==='website'?sheet:site;
    if(record?.kind==='makeup'){
      const leaveKey='attendance:'+record.leaveId;
      const origin=(to==='website'?s:w).get(leaveKey);
      const target=(to==='website'?w:s).get(leaveKey);
      const isLeave=value=>value&&['personal','sick'].includes(value.status)&&value.date<=record.date;
      if(!isLeave(origin)||!isLeave(target)||clashes.has(leaveKey)){
        conflicts.push({key,reason:'verify_original_leave'});continue;
      }
    }
    if(record)actions.push({key,to,record,expected:to==='website'?site:sheet});
  }
  return {actions,conflicts};
}
