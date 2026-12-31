import test from 'node:test';
import assert from 'node:assert/strict';
import { __test } from '../worker/src/index.js';

test('all ten Firebase callable operations have Worker route equivalents', () => {
  const expected = ['ensureClientRole','setStaffRole','createLead','createAppointment','saveProperty','deleteProperty','setPropertyStatus','assignLead','setLeadStatus','setAppointmentStatus'];
  for (const route of expected) assert.equal(__test.ROUTES.has(route), true, route);
});

test('Worker does not expose an unprotected role or metrics route', () => {
  assert.equal(__test.ROUTES.has('setClaims'), false);
  assert.equal(__test.ROUTES.has('getExecutiveMetrics'), false);
});

test('MFA is mandatory for staff actions', () => {
  assert.throws(() => __test.requireRole({role:'agent'}, ['agent','admin'], true), /Authentification multifacteur/);
  assert.doesNotThrow(() => __test.requireRole({role:'agent',firebase:{sign_in_second_factor:'totp'}}, ['agent','admin'], true));
});

test('staff role allowlist rejects client-side privilege escalation', () => {
  assert.throws(() => __test.assertAdmin({role:'client',superAdmin:false,firebase:{sign_in_second_factor:'totp'}}), /administration/);
  assert.throws(() => __test.assertAdmin({role:'admin'}), /multifacteur/);
  assert.doesNotThrow(() => __test.assertAdmin({role:'admin',firebase:{sign_in_second_factor:'totp'}}));
  assert.doesNotThrow(() => __test.assertAdmin({role:'client',superAdmin:true,firebase:{sign_in_second_factor:'totp'}}));
});

test('property validation rejects non-HTTPS and unapproved image hosts', () => {
  const base = {title:'Villa',type:'Villa',mode:'Vente',country:'Haïti',city:'Léogâne',price:100000,currency:'USD',area:100,beds:2,baths:1,description:'Description'};
  assert.throws(() => __test.validateProperty({...base,image:'http://images.unsplash.com/photo'}), /URL photo/);
  assert.throws(() => __test.validateProperty({...base,image:'https://evil.example/photo.jpg'}), /URL photo/);
  assert.equal(__test.validateProperty({...base,image:'https://images.unsplash.com/photo'}).title,'Villa');
});

test('Firestore REST field encoding round-trips supported primitive values', () => {
  const source = {name:'Test',count:12,active:true,nullable:null,ratio:1.5,tags:['a','b']};
  assert.deepEqual(__test.fromFields(__test.toFields(source)), source);
});

test('browser-facing Worker route list does not include Firestore direct-write helpers', () => {
  for (const name of ['writeDoc','deleteDoc','setClaims','dailyLimit','googleAccessToken']) assert.equal(__test.ROUTES.has(name),false);
});
