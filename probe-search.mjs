import { __test } from "./index.js";
const list = __test.listSessions();
const id = list[0].id;
let r, calls = 0;
do { r = __test.searchSession(id, "插件", 5); calls += 1; } while (!r.done && calls < 40);
console.log("整个会话可搜：消息 " + r.indexed + " 条，命中 " + r.total + " 处，第一处 第 " + r.hits[0].ordinal + "/" + r.hits[0].total + " 条");
