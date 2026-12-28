// Bounded Stripe REST operations for the two coaching checkout routes. Native
// fetch keeps these modern-function bundles independent of runtime npm loading.
class StripeCheckoutClient {
 static encode(params){
    const body=new URLSearchParams();
    function append(key,value){
     if(value===undefined||value===null)return;
     if(Array.isArray(value))value.forEach((item,index)=>append(`${key}[${index}]`,item));
     else if(typeof value==='object')Object.entries(value).forEach(([child,item])=>append(`${key}[${child}]`,item));
     else body.append(key,String(value));
    }
    Object.entries(params).forEach(([key,value])=>append(key,value));
    return body;
 }
 constructor(secret,{apiVersion}={}) {
  const request=async(path,method='GET',params=null,options={})=>{
   const headers={Authorization:`Bearer ${secret}`,'Stripe-Version':apiVersion};
   const init={method,headers};
   if(params){
    const body=StripeCheckoutClient.encode(params);
    headers['Content-Type']='application/x-www-form-urlencoded';init.body=body;
   }
   if(options.idempotencyKey)headers['Idempotency-Key']=options.idempotencyKey;
   const response=await fetch(`https://api.stripe.com/v1/${path}`,init);
   const result=await response.json();if(!response.ok)throw Error('Stripe checkout request failed');return result;
  };
  this.customers={listByEmail:email=>request('customers?limit=100&email='+encodeURIComponent(email))};
  this.prices={retrieve:id=>request('prices/'+encodeURIComponent(id))};
  this.checkout={sessions:{create:(params,options)=>request('checkout/sessions','POST',params,options),retrieve:id=>request('checkout/sessions/'+encodeURIComponent(id)),expire:id=>request('checkout/sessions/'+encodeURIComponent(id)+'/expire','POST',{})}};
  this.subscriptionSchedules={retrieve:id=>request('subscription_schedules/'+encodeURIComponent(id))};
  this.charges={retrieve:id=>request('charges/'+encodeURIComponent(id))};
  this.invoicePayments={list:intent=>request('invoice_payments?limit=20&payment%5Btype%5D=payment_intent&payment%5Bpayment_intent%5D='+encodeURIComponent(intent))};
  this.invoices={retrieve:id=>request('invoices/'+encodeURIComponent(id)+'?expand%5B%5D=payments')};
  this.subscriptions={retrieve:id=>request('subscriptions/'+encodeURIComponent(id)),list:customer=>request('subscriptions?customer='+encodeURIComponent(customer)+'&status=all&limit=100')};
 }
}
module.exports=StripeCheckoutClient;
