/* 本地适配：wink-tokenizer 接口的最小分词实现（小聊自研，非上游源码） */
module.exports=function(){return{tokenize:function(s){return String(s||'').toLowerCase().match(/[a-z']+|[\u4e00-\u9fa5]|[^\s\w]/g)?.map(function(v){return{value:v,tag:/[a-z']/.test(v)?'word':'punctuation'};})||[];}};};
