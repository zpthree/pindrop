import {test} from 'node:test';import assert from 'node:assert/strict';
import {requestGate} from '../src/lib/server/security.js';
test('cookie mutations require same origin; bearer CORS only explicit extensions',()=>{
 const portal='https://portal.example.test', ext='chrome-extension://abcdefghijklmnopabcdefghijklmnop';
 assert.throws(()=>requestGate(new Request(portal,{headers:{origin:''}}),portal,[ext]),{status:403});
 assert.throws(()=>requestGate(new Request(portal+'/api/projects',{method:'POST',headers:{origin:'https://evil.test'}}),portal,[ext]));
 assert.throws(()=>requestGate(new Request(portal+'/api/projects',{method:'POST'}),portal,[ext]));
 assert.equal(requestGate(new Request(portal+'/api/projects',{method:'POST',headers:{origin:portal}}),portal,[ext]),null);
 assert.equal(requestGate(new Request(portal+'/api/reports',{headers:{origin:ext,authorization:'Bearer sample'}}),portal,[ext]),ext);
 assert.throws(()=>requestGate(new Request(portal+'/api/reports',{headers:{origin:'chrome-extension://other',authorization:'Bearer sample'}}),portal,[ext]));
});
