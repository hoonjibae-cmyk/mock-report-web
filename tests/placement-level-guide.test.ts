import test from 'node:test';
import assert from 'node:assert/strict';
import {placementLevelGuide,type PlacementLevelState} from '../lib/placement-level-guide';

const state:PlacementLevelState={gradePolicy:{cutoff:'2027-01-01'},levels:[
 {id:'m4',name:'M4',grade:'중1',order:4},
 {id:'u',name:'중1유클래스',grade:'중1',order:1},
 {id:'old',name:'폐지 레벨',grade:'중1',order:0,archived:true},
 {id:'m5',name:'M5',grade:'중1',order:3},
 {id:'m5s',name:'M5S',grade:'중1',order:2},
 {id:'other',name:'M7',grade:'중2',order:1}],classes:[
 {id:'mw',grade:'중1',levelId:'m5'},
 {id:'tt',grade:'중1',levelId:'m5s'},
 {id:'u-tt',grade:'중1',levelId:'u'}]};

test('uses placement grade and configured hierarchy across all schedules, including a weekday-only level',()=>{
 const guide=placementLevelGuide('2027 겨울학기',state,'mw')!;
 assert.equal(guide.gradeLabel,'예비중1');assert.equal(guide.termLabel,'겨울학기');
 assert.deepEqual(guide.levels.map(l=>l.name),['예비중1 유클래스','M5S','M5','M4']);
 assert.deepEqual(guide.levels.filter(l=>l.assigned).map(l=>l.id),['m5']);
 assert.deepEqual(placementLevelGuide('2027 겨울학기',state,'tt')!.levels.map(l=>l.name),guide.levels.map(l=>l.name));
});
test('summer names have no prospective prefix; later winter years use the workspace policy',()=>{
 assert.equal(placementLevelGuide('2028 겨울학기',state,'mw')!.gradeLabel,'예비중1');
 const summer=placementLevelGuide('2027 여름학기',{...state,gradePolicy:null},'u-tt')!;
 assert.equal(summer.gradeLabel,'중1');assert.equal(summer.levels[0].name,'중1 유클래스');
});
test('honors updated configuration rather than parsing M-level names or class capacities',()=>{
 const levels=state.levels!.map(l=>l.id==='m5s'?{...l,name:'심화',order:5}:l);
 assert.deepEqual(placementLevelGuide('2027 겨울학기',{...state,levels},'mw')!.levels.map(l=>l.id),['u','m5','m4','m5s']);
 assert.equal(placementLevelGuide('2027 겨울학기',state,'unknown'),null);
 assert.equal(placementLevelGuide('2027 겨울학기',{...state,levels:[]},'mw'),null);
 assert.equal(placementLevelGuide('2027 겨울학기',{...state,classes:state.classes.map(c=>({...c,archived:true}))},'mw'),null);
});
