import {test} from 'node:test';
import assert from 'node:assert/strict';
import api from './src/index.ts';

test('API returns a fixed error without backend exception details',async()=>{
  for(const cause of [new Error('private database detail'),'private string detail']){
    const env={DB:{prepare(){throw cause}}};
    const request=new Request('https://example.invalid/v1/device/register',{
      method:'POST',body:JSON.stringify({name:'test',os:'Windows'})
    });
    const response=await api.fetch(request,env);
    assert.equal(response.status,500);
    assert.deepEqual(await response.json(),{error:'internal_error',message:'服务暂时不可用，请稍后重试'});
  }
});
