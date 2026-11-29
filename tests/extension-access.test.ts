import test from 'node:test';
import assert from 'node:assert/strict';
import {accessExpiry,approvalRules,approvedExtensionEmail} from '../src/lib/server/extension-access';
test('extension code defaults to 24 hours and accepts only the four requested durations',()=>{
 assert.equal(accessExpiry(undefined,0).getTime(),24*3600000);
 for(const hours of [1,24,72,168])assert.equal(accessExpiry(hours,500).getTime(),500+hours*3600000);
 for(const hours of [0,2,-1,169,'24',Infinity,null])assert.throws(()=>accessExpiry(hours,0));
});
test('extension approvals support exact normalized emails and domains, without sibling or subdomain access',()=>{
 const rules=approvalRules([' PERSON@EXAMPLE.TEST ','Team.test','@TEAM.TEST']);
 assert.deepEqual(rules,['person@example.test','@team.test']);
 assert.equal(approvedExtensionEmail('PERSON@example.test',rules),true);
 assert.equal(approvedExtensionEmail('other@example.test',rules),false);
 assert.equal(approvedExtensionEmail('other@team.test',rules),true);
 for(const email of ['other@sub.team.test','other@evilteam.test','other@team.test.evil','invalid'])assert.equal(approvedExtensionEmail(email,rules),false);
 for(const value of [[],['*'],['https://team.test'],['*.team.test'],['a@b@test.com'],['-team.test']])assert.throws(()=>approvalRules(value));
});
