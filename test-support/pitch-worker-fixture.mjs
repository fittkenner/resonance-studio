// Protocol-only fixture. This is NOT a model and emits no actual predictions.
let data=Buffer.alloc(0),count=0;
process.stdout.write(JSON.stringify({ready:true})+'\n');
process.stdin.on('data',chunk=>{
  data=Buffer.concat([data,chunk]);while(data.length>=4){const n=data.readUInt32BE();if(data.length<n+4)return;const input=data.subarray(4,n+4).toString();data=data.subarray(n+4);count++;
    if(input==='hang')continue;
    if(input==='crash')process.exit(3);
    if(input==='malformed'){process.stdout.write('not-json\n');continue}
    if(input==='oversize'){process.stdout.write('x'.repeat(2*1024*1024+1));continue}
    process.stdout.write(JSON.stringify({events:[process.pid,count,input]})+'\n');
  }
});
