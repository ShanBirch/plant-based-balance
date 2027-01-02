import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {coachingCheckoutEvent} from '../netlify/edge-functions/lib/coaching-checkout-event.js';
const Stripe=createRequire(import.meta.url)('stripe');
const stripe=new Stripe('sk_test_fixture');
const secret='whsec_fixture';
const metadata={agreement_id:crypto.randomUUID(),balance_plan:'standard_zoom_coaching_weekly'};
const initial={livemode:true,customer:'cus_mock',currency:'aud',subscription:'sub_mock'};
const subscription={id:'sub_mock',livemode:true,customer:'cus_mock',status:'active',metadata};

test('signed delayed checkout events reconcile against Stripe and never fulfil on completion or failure',async()=>{
 const source=readFileSync('netlify/edge-functions/stripe-webhook.js','utf8');
 assert(source.indexOf('constructEventAsync(')>0 && source.indexOf('constructEventAsync(')<source.indexOf('await coachingCheckoutEvent('));
 const current={...initial,id:'cs_mock',invoice:'in_mock',metadata,mode:'subscription',status:'complete',payment_status:'unpaid',amount_total:40400};
 const invoice={...initial,id:'in_mock',billing_reason:'subscription_create',status:'open',amount_paid:0};
 const client={guestSession:async()=>current,subscriptions:{retrieve:async()=>subscription},invoices:{retrieve:async()=>invoice}};
 const alerts=new Set(),sales=new Set();
 async function dispatch(name,wrong=false){
  const payload=JSON.stringify({id:'evt_fixture',type:'checkout.session.'+name,livemode:true,data:{object:current}});
  const sig=stripe.webhooks.generateTestHeaderString({payload,secret});
  const event=await stripe.webhooks.constructEventAsync(payload,sig,wrong?'whsec_wrong':secret);
  return coachingCheckoutEvent(event,client,async a=>alerts.add(a.idempotency_key),async(c,s,i)=>sales.add(i.id));
 }
 await assert.rejects(dispatch('async_payment_succeeded',true));
 await dispatch('completed');
 await assert.rejects(dispatch('async_payment_succeeded'));
 await dispatch('async_payment_failed');await dispatch('async_payment_failed');
 assert.equal(sales.size,0);assert.deepEqual([...alerts],['coaching-debit-failed:cs_mock']);
 current.payment_status='paid';invoice.status='paid';invoice.amount_paid=30300;
 await assert.rejects(dispatch('async_payment_succeeded'));
 invoice.amount_paid=40400;
 await dispatch('async_payment_succeeded');await dispatch('async_payment_succeeded');
 assert.equal(await dispatch('async_payment_failed'),'Payment already recovered');
 assert.deepEqual([...sales],['in_mock']);
 assert.equal(await dispatch('completed'),undefined);
 current.metadata={};assert.equal(await dispatch('async_payment_failed'),undefined);
});
