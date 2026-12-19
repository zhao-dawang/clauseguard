import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { LawsView } from "../src/components/LawsView";
import { DiffView } from "../src/components/DiffView";
import { ReviewWorkbench } from "../src/components/ReviewWorkbench";
import { clearContractVault, loadContractVault, removeContractFromVault, saveContractToVault } from "../src/lib/contract-vault";
import * as api from "../src/lib/api";
import type { DiffResult, ParseResponse, ReviewResult, SampleContract } from "../src/types/api";
const review: ReviewResult = {
  contract_title: "合同甲", effective_category: "rental", effective_role: "tenant", role_notice: null,
  disclaimer: "测试用", clauses: [], risks: [],
  summary: { overall_level: "low", headline: "测试完成", high_count: 0, medium_count: 0, safe_count: 0, verified_citation_count: 0 },
  stats: { duration_ms: 1, clause_count: 0, retrieved_laws_count: 0, hallucinations_blocked: 0, analysis_source: "offline_demo", retrieval_engine: "test" },
};
const old: DiffResult = {
  effective_category: "rental", effective_role: "tenant", role_notice: null,
  substantive_change_count: 0, ignored_noise_count: 0, overall_alert: "旧差异结果",
  changes: [], analysis_source: "offline_demo", disclaimer: "测试用",
};
const sample = {title:"示例",category:"rental",role:"tenant",old_text:"甲",new_text:"乙"} as const;
afterEach(()=>{vi.restoreAllMocks(); localStorage.clear()});
describe("功能回归",()=>{
  it("存储写入失败不虚报记录、不因空间不足删除旧合同",()=>{
    saveContractToVault(review,"甲");
    const write = vi.spyOn(Storage.prototype,"setItem");
    // An attempted second write would mean the records were silently truncated.
    write.mockImplementation(function(this:Storage,_key,value){
      if(JSON.parse(value).length>1) throw new DOMException("quota","QuotaExceededError");
      throw Error("unexpected truncation attempt");
    });
    expect(()=>saveContractToVault(review,"乙")).toThrow();
    expect(loadContractVault().map(x=>x.source_text)).toEqual(["甲"]);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("删除或清空失败保留已有记录",()=>{
    const {record}=saveContractToVault(review,"甲");
    vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw Error("blocked")});
    vi.spyOn(Storage.prototype,"removeItem").mockImplementation(()=>{throw Error("blocked")});
    expect(()=>removeContractFromVault(record.id)).toThrow();
    expect(()=>clearContractVault()).toThrow();
    expect(loadContractVault()).toHaveLength(1);
  });
  it("同一站点另一页删掉一个合同时，合同夹徽标与列表同时从两份变为一份",async()=>{
    vi.spyOn(api,"fetchHealth").mockResolvedValue({status:"ok",mode:"demo_only",laws_count:0,retrieval_engine:"local"});
    vi.spyOn(api,"fetchSamples").mockResolvedValue({contracts:[],diff_sample:sample});
    const {record}=saveContractToVault(review,"保留");
    saveContractToVault({...review,contract_title:"待删合同"},"待删");
    render(<App/>);
    fireEvent.click(await screen.findByRole("button",{name:/合同夹\s*\(2\)/}));
    await screen.findByText("待删合同");
    const key=localStorage.key(0)!;
    await act(async()=>{
      localStorage.setItem(key,JSON.stringify([record]));
      window.dispatchEvent(new StorageEvent("storage",{key,storageArea:localStorage}));
    });
    await screen.findByRole("button",{name:/合同夹\s*\(1\)/});
    expect(screen.queryByText("待删合同")).toBeNull();
    expect(screen.getByText("合同甲")).toBeInTheDocument();
  });
  it("审阅成功但不能存盘时，给出导出办法，不显示已保存",async()=>{
    vi.spyOn(api,"streamReview").mockResolvedValue(review);
    render(<ReviewWorkbench samples={[]} demoMode onToggleDemoMode={()=>{}} onOpenImport={()=>{}} onSavedToVault={()=>{throw Error("quota")}} pendingSubmission={{title:"甲",text:"甲",contract_type:"auto",user_role:"auto"}}/>);
    await screen.findByText(/审阅已完成，但未能保存到本地/);
    expect(screen.getByRole("button",{name:"Markdown"})).toBeEnabled();
    expect(screen.queryByText(/我的合同（已存本地）/)).toBeNull();
  });
  it("法规加载失败可以重试，成功得到空结果时才显示无匹配",async()=>{
    const request=vi.spyOn(api,"fetchLaws").mockRejectedValueOnce(Error("offline")).mockResolvedValue({total:0,laws:[]});
    render(<LawsView/>);
    await screen.findByRole("alert");
    expect(screen.queryByText(/未找到包含/)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"重试"}));
    await screen.findByText(/未找到包含/);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it("修改输入使已完成及迟到的旧对比失效",async()=>{
    let finish!:(x:DiffResult)=>void;
    vi.spyOn(api,"runDiff").mockResolvedValueOnce(old).mockImplementationOnce(()=>new Promise(r=>{finish=r}));
    render(<DiffView diffSample={sample} demoMode={true}/>);
    await screen.findByText(old.overall_alert);
    fireEvent.change(screen.getByPlaceholderText(/粘贴初版/),{target:{value:"签订新文本"}});
    expect(screen.queryByText(old.overall_alert)).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:/开始抓鬼对比/}));
    fireEvent.change(screen.getByPlaceholderText(/粘贴对方/),{target:{value:"再改"}});
    await act(async()=>finish(old));
    expect(screen.queryByText(old.overall_alert)).toBeNull();
  });
  it("审阅新合同失败时不冒用旧报告或已存标记",async()=>{
    const initial={id:"one",saved_at:"now",source_text:"甲",result:review};
    const props={samples:[],initialVaultRecord:initial,demoMode:true,onToggleDemoMode:()=>{},onOpenImport:()=>{}};
    vi.spyOn(api,"streamReview").mockRejectedValue(Error("测试中断"));
    const ui=render(<ReviewWorkbench {...props}/>);
    await screen.findByText("合同甲");
    ui.rerender(<ReviewWorkbench {...props} initialVaultRecord={null} pendingSubmission={{title:"乙",text:"新文本",contract_type:"auto",user_role:"auto"}}/>);
    await screen.findByText("测试中断");
    expect(screen.queryByText("合同甲")).toBeNull();
    expect(screen.queryByRole("button",{name:"Markdown"})).toBeNull();
    expect(screen.queryByText(/我的合同（已存本地）/)).toBeNull();
  });
  it("导入文件后手动修改输入，不被迟到的文件解析覆盖",async()=>{
    let finish!:(p:ParseResponse)=>void;
    vi.spyOn(api,"runDiff").mockResolvedValue(old);
    vi.spyOn(api,"parseDocument").mockImplementation(()=>new Promise(r=>{finish=r}));
    const {container}=render(<DiffView diffSample={sample} demoMode/>);
    await screen.findByText(old.overall_alert);
    fireEvent.change(container.querySelector("input[type=file]")!, {target:{files:[new File(["上传材料"],"test.txt")]}});
    const before=screen.getByPlaceholderText(/粘贴初版/);
    fireEvent.change(before,{target:{value:"我的新输入"}});
    await act(async()=>finish({filename:"test.txt",text:"过时的上传文本",char_count:7,clause_count:1,inferred_category:"rental",inferred_role:"tenant",intern_auto_detected:false}));
    expect(before).toHaveValue("我的新输入");
  });
  it("示例稍后加载时，不应取消用户已经提交的审阅",async()=>{
    let finish!:(r:ReviewResult)=>void;
    vi.spyOn(api,"streamReview").mockImplementation(()=>new Promise(r=>{finish=r}));
    const example:SampleContract={sample_id:"preset",title:"预置示例",badge:"测试",category:"rental",role:"tenant",description:"",text:"样例",preset_review:{...review,contract_title:"旧示例"}};
    const props={demoMode:true,onToggleDemoMode:()=>{},onOpenImport:()=>{},onSavedToVault:vi.fn()};
    const page=render(<ReviewWorkbench {...props} samples={[]} pendingSubmission={{title:"甲",text:"新合同",contract_type:"auto",user_role:"auto"}}/>);
    page.rerender(<ReviewWorkbench {...props} samples={[example]} pendingSubmission={null}/>);
    await act(async()=>finish(review));
    await screen.findByText("合同甲");
    expect(props.onSavedToVault).toHaveBeenCalledTimes(1);
  });
  it("离开工作台后迟到的审阅不会写入合同夹",async()=>{
    let finish!:(r:ReviewResult)=>void;
    vi.spyOn(api,"streamReview").mockImplementation(()=>new Promise(r=>{finish=r}));
    const onSaved=vi.fn();
    const {unmount}=render(<ReviewWorkbench samples={[]} demoMode onToggleDemoMode={()=>{}} onOpenImport={()=>{}} onSavedToVault={onSaved} pendingSubmission={{title:"乙",text:"新",contract_type:"auto",user_role:"auto"}}/>);
    await waitFor(()=>expect(finish).toBeTypeOf("function"));
    unmount(); await act(async()=>finish(review)); expect(onSaved).not.toHaveBeenCalled();
  });
});
