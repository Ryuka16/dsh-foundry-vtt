// Test preload only. Never contacts relay; every path is mocked explicitly.
globalThis.fetch=async(url,options={})=>{
 const u=new URL(url),body=options.body?JSON.parse(options.body):{};
 const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
 if(u.pathname==='/clients')return json({clients:[{clientId:'mock',worldId:'mock-world',systemVersion:'5.3.3',foundryVersion:'13.351',connectedSince:'1'}]});
 if(u.pathname==='/execute-js'){
  if(body.script==='throw Error("fixture");')return json({success:false,error:'fixture browser error'});
  if(body.script==='return false;')return json({success:true,result:false});
  if(body.script==='return null;')return json({success:true,result:null});
  return json({success:true,result:{error:'business value'}});
 }
 if(u.pathname==='/get')return json({name:'fixture',system:{}});
 if(u.pathname==='/chat')return json({success:true});
 throw Error('MOCK_UNEXPECTED_PATH: '+u.pathname);
};
