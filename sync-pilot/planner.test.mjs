import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preview} from './planner.mjs';
const run=(baseline,sheets,website)=>preview({baseline,sheets,website,complete:true});
const a={kind:'attendance',id:'class_session_student_1',student:'fictional_A',classId:'fictional_class',date:'2026-12-12',status:'personal'};
const r={kind:'receipt',id:'receipt_1',student:'fictional_A',classId:'fictional_class',date:'2026-12-04',feeMonth:'2026-12',amountCents:60000,method:'payme'};
const m={kind:'makeup',id:'makeup_1',leaveId:a.id,date:'2027-01-09',completed:true};
test('attendance sheets to website; original state included',()=>assert.deepEqual(run([],[a],[]),{actions:[{key:'attendance:'+a.id,to:'website',record:a,expected:null}],conflicts:[]}));
test('website edit to Sheets; correct compare-before-write expectation',()=>{
  const b={...a,status:'sick'}; assert.deepEqual(run([a],[a],[b]).actions[0],{key:'attendance:'+a.id,to:'sheets',record:b,expected:a});
});
test('same completed sync is a no-op',()=>assert.deepEqual(run([a],[a],[a]),{actions:[],conflicts:[]}));
test('different edits on both sides stop',()=>assert.equal(run([a],[{...a,status:'sick'}],[{...a,status:'present'}]).conflicts[0].reason,'both_sides_changed'));
test('existing record missing is never propagated as deletion',()=>assert.equal(run([a],[],[a]).conflicts[0].reason,'missing_existing_record'));
test('different IDs for same student/date/class need mapping',()=>assert.equal(run([],[a],[{...a,id:'different_alias'}]).conflicts[0].reason,'ambiguous_identity'));
test('same payment amount/date can be two separate receipts for different months',()=>assert.equal(run([],[r,{...r,id:'receipt_2',feeMonth:'2026-11'}],[]).actions.length,2));
test('moving a received payment to another month needs explicit review',()=>assert.equal(run([r],[{...r,feeMonth:'2026-11'}],[r]).conflicts[0].reason,'review_receipt_correction'));
test('completed January make-up can refer to December leave; one credit only',()=>{
  assert.equal(run([a],[a],[a,m]).actions[0].record.leaveId,a.id);
  assert.throws(()=>run([a],[a],[a,m,{...m,id:'extra'}]),/Duplicate/);
  assert.equal(run([a],[a,m],[a,{...m,id:'extra'}]).actions.length,0);
  assert.throws(()=>run([a],[a],[a,{...m,completed:false}]),/Only completed/);
});
test('incomplete snapshots, invalid dates or unresolved amounts fail closed',()=>{
  assert.throws(()=>preview({baseline:[],sheets:[a],website:[],complete:false}),/complete/);
  assert.throws(()=>run([],[{...a,date:'2026-02-30'}],[]),/Invalid/);
  assert.throws(()=>run([],[{...r,amountCents:0}],[]),/actual/);
});
test('make-up waits if destination cannot verify its original leave',()=>{
  assert.equal(run([],[a,m],[]).conflicts[0].reason,'verify_original_leave');
});
test('mirrored pilot results converge without a bounce-back',()=>{
  const result=run([], [a], [r]);
  const site=[r,...result.actions.filter(x=>x.to==='website').map(x=>x.record)];
  const sheet=[a,...result.actions.filter(x=>x.to==='sheets').map(x=>x.record)];
  assert.deepEqual(run([a,r],sheet,site),{actions:[],conflicts:[]});
});
