const paragraph =
  "每轮测试都使用相同的中文内容，检查聊天记录、表格和代码能否保持稳定。观察页面滚动、代码高亮和分块更新。";
export const unit = [
  "## 输出样例",
  paragraph.repeat(3),
  "- 第一步，准备数据\n- 第二步，运行程序\n- 第三步，核对结果",
  "|项目|耗时|\n|---|---:|\n|排版|12|\n|脚本|18|",
  "~~~typescript\nfunction add(x: number, y: number) {\n  return x + y;\n}\n~~~",
  paragraph + " 公式 $x^2+y^2=z^2$。",
  "~~~python\nfor i in range(20):\n    print(i ** 2)\n~~~",
  paragraph,
  "",
].join("\n\n");
