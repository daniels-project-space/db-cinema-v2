const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const browserSource=fs.readFileSync(path.join(__dirname,'../test-membership-browser.cjs'),'utf8');
const connect=new Function('require',browserSource.slice(0,browserSource.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function payTestCheckout(url,stripe,sessionId){
 const initial = await stripe.checkout.sessions.retrieve(sessionId);
 if (initial.livemode !== false || initial.status !== 'open' || initial.url !== url ||
     new URL(url).origin !== 'https://checkout.stripe.com') {
  throw Error('Refusing to enter test card details outside an open Stripe sandbox checkout.');
 }
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stripe-test-checkout-'));
 const browser=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore',detached:true});let client, embeddedForm;
 try{
  let port;for(let i=0;i<150;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break}catch{await wait(100)}}if(!port)throw Error('Test browser did not start');
  process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url});
  for (let attempt=0;attempt<90;attempt++) {
   const targets=await fetch(`${process.env.DBC_CDP_URL}/json/list`).then(response=>response.json());
   const frame=targets.find(target=>target.type==='iframe' && target.url.startsWith('https://js.stripe.com/v3/elements-inner-habanero-'));
   if(frame){embeddedForm=await connect(undefined,frame.id);break;}
   const legacyReady=await client.evaluate(`!!document.querySelector('#payment-method-label-card,input[name="cardNumber"]')`);
   if(legacyReady)break;
   await wait(1000);
  }
  const form=embeddedForm??client;
  const cardName=embeddedForm?'number':'cardNumber';
  if(embeddedForm){
   for(let attempt=0;attempt<90;attempt++){
    const ready=await form.evaluate(`(()=>{
     if(document.querySelector('input[name="number"]'))return true;
     const option=Array.from(document.querySelectorAll('[role="radio"],[role="button"],[role="tab"]'))
      .find(element=>element.innerText.trim().startsWith('Card'));
     if(option?.getAttribute('aria-expanded')==='false')option.click();
     return false;
    })()`);
    if(ready)break;
    await wait(500);
   }
  }else{
   await form.evaluate(`document.getElementById('payment-method-label-card')?.click()`);
   for(let attempt=0;attempt<90;attempt++){
    if(await form.evaluate(`!!document.querySelector('input[name="cardNumber"]')`))break;
    await wait(500);
   }
  }
  async function type(name,value,required=false,target=form){
   const selector=`input[name="${name}"]`;
   const found=await target.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||!e.offsetWidth)return false;e.focus();return document.activeElement===e})()`);
   if(required&&!found)throw Error(`Stripe test checkout field not found: ${name}`);
   if(found)await target.cmd('Input.insertText',{text:value});
  }
  await type(cardName,'4242424242424242',true);
  await type(embeddedForm?'expiry':'cardExpiry','1234',true);
  await type(embeddedForm?'cvc':'cardCvc','123',true);
  await type(embeddedForm?'postalCode':'billingPostalCode','WC2N 5EJ');
  // Stripe can mount the cardholder name after card details or in the parent checkout.
  for(let attempt=0;attempt<8;attempt++){
   let nameReady=false;
   for(const target of embeddedForm?[embeddedForm,client]:[client]){
    const name=await target.evaluate(`(()=>{const e=[...document.querySelectorAll('input[name="name"],input[name="billingName"]')].find(input=>input.offsetWidth&&!input.disabled);return e?{field:e.name,filled:!!e.value.trim()}:null})()`);
    if(!name)continue;
    if(!name.filled)await type(name.field,'Synthetic Renter',false,target);
    nameReady=await target.evaluate(`!!document.querySelector('input[name="'+${JSON.stringify(name.field)}+'"]')?.value.trim()`);
   }
   if(nameReady)break;
   await wait(250);
  }
  await form.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');if(!b)throw Error('Missing Stripe test submit');b.click()})()`);
  for(let i=0;i<90;i++){
   const session=await stripe.checkout.sessions.retrieve(sessionId);
   const cardSetupCompleted=session.mode==='setup'&&session.payment_status==='no_payment_required';
   if(session.status==='complete'&&(session.payment_status==='paid'||cardSetupCompleted))return session;
   await wait(1000);
  }
  const session=await stripe.checkout.sessions.retrieve(sessionId,{expand:['payment_intent','setup_intent']});
  const intent=session.payment_intent??session.setup_intent;
  const browserState=await form.evaluate(`(()=>({
   fields:Array.from(document.querySelectorAll('input')).filter(input=>input.offsetWidth).map(input=>({name:input.name,valid:input.validity.valid,empty:!input.value,invalid:input.getAttribute('aria-invalid')==='true'})),
   submitDisabled:document.querySelector('button[type="submit"]')?.disabled??null,
   alertCount:document.querySelectorAll('[role="alert"]').length
  }))()`).catch(()=>null);
  throw Error('Stripe test checkout did not complete: '+JSON.stringify({
   status:session.status,paymentStatus:session.payment_status,intentStatus:intent?.status,errorCode:intent?.last_payment_error?.code??intent?.last_setup_error?.code,browserState,
  }));
 }finally{embeddedForm?.close();client?.close();if(browser.pid)try{process.kill(-browser.pid,'SIGTERM')}catch(error){if(error.code!=='ESRCH')throw error}await new Promise(resolve=>browser.exitCode!==null||browser.signalCode!==null?resolve():browser.once('exit',resolve));await wait(500);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
module.exports={payTestCheckout};
