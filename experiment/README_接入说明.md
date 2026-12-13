# 前端素材接入

同目录读取 manifest.json、question_sets.json 和 participant_instructions.json，视频/语音/路径保持相对路径。候选静音、playsinline，每题只播放一条共享音轨。9.8秒、20fps、196帧、1280×720。

按后台指定的trial_id加载三个匿名候选及位置；前端不自行拼题，不改视频、种子或窗口。问题按question_set读取，允许相同分数。同一浏览器可保存并切换多个编号，状态与提交按编号隔离。

collection_enabled=false，先做内部联调。正式开放须完成网站播放、Supabase保存和导出验收。后台对应与编号规则在兄弟目录02，验收文件在03，两目录不公开。
