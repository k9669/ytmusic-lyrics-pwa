/**
 * Auto Traditional Chinese (zh-TW) Bilingual Translation & JP / KR / ZH Romanization Engine
 * - Smart song-level + line-level language detection (handles all-Kanji lines inside JP songs!)
 * - Instant zero-latency offline Hangul & Kana romanizers as immediate preview / offline fallback
 * - Batched Google Translate GTX (dt=t + dt=rm) with verified ⟨i⟩ line alignment
 * - Unambiguous Simplified -> Traditional Chinese polish normalizer
 * - localStorage LRU cache (45 songs)
 */

const CACHE_STORAGE_KEY = 'ytm_lyrics_tr_cache_v2';
const MAX_CACHE_SONGS = 45;

const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
const HANZI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const LATIN_RE = /[A-Za-z]/;

// Unambiguous Simplified -> Traditional Chinese polish dictionary (avoids 1-to-many traps like 干/后/发/只/面)
const S2T_MAP = {
  '来': '來', '让': '讓', '们': '們', '价': '價', '这': '這', '说': '說', '为': '為', '爱': '愛', '时': '時', '间': '間',
  '梦': '夢', '声': '聲', '动': '動', '欢': '歡', '对': '對', '错': '錯', '经': '經', '过': '過', '会': '會', '还': '還',
  '无': '無', '从': '從', '听': '聽', '见': '見', '风': '風', '泪': '淚', '飞': '飛', '归': '歸', '离': '離', '给': '給',
  '愿': '願', '变': '變', '样': '樣', '头': '頭', '脸': '臉', '关': '關', '开': '開', '门': '門', '灯': '燈', '热': '熱',
  '轻': '輕', '远': '遠', '边': '邊', '点': '點', '线': '線', '实': '實', '现': '現', '觉': '覺', '记': '記', '忆': '憶',
  '写': '寫', '画': '畫', '诗': '詩', '话': '話', '语': '語', '问': '問', '题': '題', '难': '難', '简': '簡', '单': '單',
  '独': '獨', '拥': '擁', '牵': '牽', '紧': '緊', '满': '滿', '伤': '傷', '乐': '樂', '惊': '驚', '惧': '懼', '担': '擔',
  '忧': '憂', '静': '靜', '闹': '鬧', '响': '響', '蓝': '藍', '绿': '綠', '红': '紅', '黄': '黃', '银': '銀', '铁': '鐵',
  '桥': '橋', '车': '車', '机': '機', '场': '場', '园': '園', '树': '樹', '叶': '葉', '鸟': '鳥', '鱼': '魚', '马': '馬',
  '龙': '龍', '猫': '貓', '长': '長', '宽': '寬', '浅': '淺', '旧': '舊', '节': '節', '岁': '歲', '阳': '陽', '阴': '陰',
  '尘': '塵', '雾': '霧', '冻': '凍', '烧': '燒', '烟': '煙', '灭': '滅', '闪': '閃', '辉': '輝', '灿': '燦', '烂': '爛',
  '净': '淨', '纯': '純', '洁': '潔', '断': '斷', '续': '續', '终': '終', '暂': '暫', '缓': '緩', '稳': '穩', '摇': '搖',
  '颤': '顫', '跃': '躍', '赶': '趕', '寻': '尋', '获': '獲', '丢': '丟', '带': '帶', '认': '認', '识': '識', '选': '選',
  '择': '擇', '决': '決', '习': '習', '练': '練', '试': '試', '验': '驗', '证': '證', '确': '確', '赖': '賴', '释': '釋',
  '讲': '講', '谈': '談', '骂': '罵', '责': '責', '夸': '誇', '赞': '讚', '谢': '謝', '请': '請', '帮': '幫', '护': '護',
  '卫': '衛', '战': '戰', '胜': '勝', '败': '敗', '输': '輸', '赢': '贏', '抢': '搶', '夺': '奪', '领': '領', '导': '導',
  '诱': '誘', '骗': '騙', '瞒': '瞞', '装': '裝', '饰': '飾', '戏': '戲', '剧': '劇', '视': '視', '频': '頻', '录': '錄',
  '继': '繼', '换': '換', '转': '轉', '绕': '繞', '围': '圍', '环': '環', '层': '層', '叠': '疊', '积': '積', '弥': '彌',
  '渗': '滲', '迈': '邁', '残': '殘', '毁': '毀', '补': '補', '创': '創', '产': '產', '养': '養', '疗': '療', '药': '藥',
  '医': '醫', '强': '強', '壮': '壯', '寿': '壽', '婴': '嬰', '儿': '兒', '亲': '親', '恋': '戀', '侣': '侶', '邻': '鄰',
  '师': '師', '宾': '賓', '国': '國', '乡': '鄉', '镇': '鎮', '县': '縣', '区': '區', '际': '際', '纪': '紀', '传': '傳',
  '统': '統', '礼': '禮', '仪': '儀', '庆': '慶', '贺': '賀', '运': '運', '缘': '緣', '债': '債', '钱': '錢', '财': '財',
  '贵': '貴', '贫': '貧', '穷': '窮', '买': '買', '卖': '賣', '购': '購', '赠': '贈', '奖': '獎', '励': '勵', '罚': '罰',
  '狱': '獄', '审': '審', '规': '規', '则': '則', '标': '標', '压': '壓', '挤': '擠', '弯': '彎', '竖': '豎', '横': '橫',
  '纵': '縱', '乱': '亂', '齐': '齊', '脏': '髒', '浓': '濃', '细': '細', '软': '軟', '韧': '韌', '涩': '澀', '湿': '濕',
  '凉': '涼', '烫': '燙', '涌': '湧', '洒': '灑', '泼': '潑', '浇': '澆', '涤': '滌', '涂': '塗', '绣': '繡', '织': '織',
  '缝': '縫', '贴': '貼', '绑': '綁', '脱': '脫', '储': '儲', '猎': '獵', '钓': '釣', '饲': '飼', '喂': '餵', '叹': '嘆',
  '唤': '喚', '啸': '嘯', '鸣': '鳴', '诵': '誦', '读': '讀', '怀': '懷', '虑': '慮', '贪': '貪', '弃': '棄', '厌': '厭',
  '烦': '煩', '闷': '悶', '闲': '閒', '懒': '懶', '奋': '奮', '闯': '闖', '游': '遊', '径': '徑', '轨': '軌', '迹': '跡',
  '应': '應', '该': '該', '当': '當', '须': '須', '仅': '僅', '刚': '剛', '将': '將', '总': '總', '屡': '屢', '尔': '爾',
  '绝': '絕', '极': '極', '颇': '頗', '渐': '漸', '尽': '盡', '谁': '誰', '么': '麼', '吗': '嗎', '呜': '嗚', '哟': '喲',
  '呗': '唄', '罢': '罷', '与': '與', '并': '並', '却': '卻', '虽': '雖', '论': '論', '属': '屬', '办': '辦', '处': '處',
  '个': '個', '条': '條', '张': '張', '块': '塊', '颗': '顆', '双': '雙', '组': '組', '队': '隊', '栋': '棟', '辆': '輛',
  '项': '項', '笔': '筆', '册': '冊', '页': '頁', '帧': '幀', '顿': '頓', '阵': '陣', '号': '號', '万': '萬', '亿': '億',
  '两': '兩', '许': '許', '种': '種', '体': '體', '电': '電', '网': '網', '脑': '腦', '气': '氣', '云': '雲', '众': '眾',
  '优': '優', '余': '餘', '侧': '側', '俩': '倆', '侦': '偵', '倾': '傾', '偿': '償', '兑': '兌', '党': '黨', '兰': '蘭',
  '兴': '興', '兹': '茲', '兽': '獸', '内': '內', '冈': '岡', '军': '軍', '农': '農', '冲': '沖', '况': '況', '凄': '淒',
  '准': '準', '减': '減', '几': '幾', '凤': '鳳', '凭': '憑', '凯': '凱', '击': '擊', '凿': '鑿', '划': '劃', '刘': '劉',
  '删': '刪', '别': '別', '剂': '劑', '剑': '劍', '劝': '勸', '务': '務', '劲': '勁', '劳': '勞', '势': '勢', '勋': '勳',
  '匀': '勻', '华': '華', '协': '協', '卢': '盧', '厂': '廠', '厅': '廳', '历': '歷', '厉': '厲', '厕': '廁', '厢': '廂',
  '厦': '廈', '厨': '廚', '参': '參', '叙': '敘', '吓': '嚇', '吕': '呂', '吨': '噸', '启': '啟', '吴': '吳', '呐': '吶',
  '呕': '嘔', '员': '員', '呛': '嗆', '咏': '詠', '咙': '嚨', '咸': '鹹', '哑': '啞', '哒': '噠', '晓': '曉', '哗': '嘩',
  '喷': '噴', '嘘': '噓', '嘱': '囑', '团': '團', '图': '圖', '圆': '圓', '圣': '聖', '坏': '壞', '坚': '堅', '坛': '壇',
  '坝': '壩', '坠': '墜', '垒': '壘', '垦': '墾', '垫': '墊', '堕': '墮', '墙': '牆', '壳': '殼', '壶': '壺', '备': '備',
  '复': '複', '够': '夠', '夹': '夾', '奥': '奧', '妆': '妝', '妇': '婦', '妈': '媽', '妩': '嫵', '娇': '嬌', '娱': '娛',
  '婶': '嬸', '孙': '孫', '学': '學', '宁': '寧', '宝': '寶', '宠': '寵', '宪': '憲', '宫': '宮', '寝': '寢', '尝': '嚐',
  '尧': '堯', '尴': '尷', '尸': '屍', '届': '屆', '屿': '嶼', '岂': '豈', '岗': '崗', '岛': '島', '岭': '嶺', '岳': '嶽',
  '峡': '峽', '峦': '巒', '崭': '嶄', '巅': '巔', '币': '幣', '帅': '帥', '帐': '帳', '帘': '簾', '帜': '幟', '广': '廣',
  '庄': '莊', '庐': '廬', '库': '庫', '庙': '廟', '庞': '龐', '废': '廢', '异': '異', '弹': '彈', '彦': '彥', '彻': '徹',
  '征': '徵', '态': '態', '怂': '慫', '怜': '憐', '恳': '懇', '恶': '惡', '恼': '惱', '惨': '慘', '惩': '懲', '惫': '憊',
  '惬': '愜', '惭': '慚', '惯': '慣', '愤': '憤', '慑': '懾', '挡': '擋', '挣': '掙', '挥': '揮', '捞': '撈', '损': '損',
  '据': '據', '扫': '掃', '扬': '揚', '扰': '擾', '抚': '撫', '抛': '拋', '拟': '擬', '拢': '攏', '拣': '揀', '拨': '撥',
  '挂': '掛', '挚': '摯', '挟': '挾', '挠': '撓', '捡': '撿', '捣': '搗', '掷': '擲', '掸': '撣', '掺': '摻', '搀': '攙',
  '搁': '擱', '搂': '摟', '搅': '攪', '携': '攜', '摄': '攝', '摆': '擺', '摊': '攤', '撑': '撐', '扑': '撲', '攒': '攢',
  '敌': '敵', '敛': '斂', '数': '數', '斋': '齋', '斩': '斬', '旷': '曠', '晕': '暈', '畅': '暢', '书': '書', '胧': '朧',
  '术': '術', '杀': '殺', '杂': '雜', '权': '權', '杨': '楊', '构': '構', '枪': '槍', '枫': '楓', '柜': '櫃', '栈': '棧',
  '栏': '欄', '栖': '棲', '档': '檔', '检': '檢', '樱': '櫻', '欧': '歐', '毕': '畢', '氢': '氫', '汉': '漢', '汤': '湯',
  '汹': '洶', '沟': '溝', '没': '沒', '沥': '瀝', '沦': '淪', '沧': '滄', '沪': '滬', '泽': '澤', '洼': '窪', '浊': '濁',
  '测': '測', '济': '濟', '浏': '瀏', '浑': '渾', '涛': '濤', '涝': '澇', '涟': '漣', '涡': '渦', '焕': '煥', '润': '潤',
  '涧': '澗', '涨': '漲', '淀': '澱', '渊': '淵', '渔': '漁', '温': '溫', '湾': '灣', '溃': '潰', '溅': '濺', '滚': '滾',
  '滞': '滯', '滤': '濾', '滥': '濫', '滨': '濱', '滩': '灘', '潇': '瀟', '潜': '潛', '澜': '瀾', '濒': '瀕', '灵': '靈',
  '灾': '災', '炉': '爐', '炖': '燉', '炜': '煒', '炼': '煉', '炽': '熾', '烁': '爍', '烃': '烴', '焖': '燜', '爷': '爺',
  '牺': '犧', '犹': '猶', '状': '狀', '狭': '狹', '狮': '獅', '猪': '豬', '献': '獻', '玛': '瑪', '珐': '琺', '琐': '瑣',
  '瑶': '瑤', '畴': '疇', '疯': '瘋', '疮': '瘡', '痴': '癡', '瘫': '癱', '皱': '皺', '盐': '鹽', '监': '監', '盖': '蓋',
  '盗': '盜', '盘': '盤', '睁': '睜', '睐': '睞', '睑': '瞼', '瞩': '矚', '矫': '矯', '矿': '礦', '码': '碼', '砖': '磚',
  '砚': '硯', '硕': '碩', '碍': '礙', '碱': '鹼', '祷': '禱', '祸': '禍', '禅': '禪', '称': '稱', '税': '稅', '窃': '竊',
  '窍': '竅', '窑': '窯', '窜': '竄', '窝': '窩', '窥': '窺', '竞': '競', '笋': '筍', '筑': '築', '筛': '篩', '筝': '箏',
  '筹': '籌', '签': '簽', '篮': '籃', '篱': '籬', '类': '類', '粘': '黏', '纤': '纖', '约': '約', '级': '級', '纬': '緯',
  '纱': '紗', '纲': '綱', '纳': '納', '纷': '紛', '纸': '紙', '纹': '紋', '纺': '紡', '纽': '紐', '绅': '紳', '绊': '絆',
  '绍': '紹', '绎': '繹', '绒': '絨', '结': '結', '绘': '繪', '绚': '絢', '络': '絡', '绞': '絞', '丝': '絲', '绢': '絹',
  '绥': '綏', '绩': '績', '绪': '緒', '绮': '綺', '绯': '緋', '绰': '綽', '绳': '繩', '维': '維', '绵': '綿', '综': '綜',
  '缀': '綴', '缔': '締', '编': '編', '缠': '纏', '缩': '縮', '缴': '繳', '罗': '羅', '羁': '羈', '翘': '翹', '耸': '聳',
  '耻': '恥', '职': '職', '联': '聯', '聪': '聰', '肃': '肅', '肠': '腸', '肤': '膚', '肾': '腎', '肿': '腫', '胀': '脹',
  '胁': '脅', '胆': '膽', '胶': '膠', '脉': '脈', '脓': '膿', '脚': '腳', '腊': '臘', '腻': '膩', '腾': '騰', '临': '臨',
  '举': '舉', '舰': '艦', '舱': '艙', '艰': '艱', '艳': '豔', '艺': '藝', '芦': '蘆', '苍': '蒼', '苏': '蘇', '苹': '蘋',
  '范': '範', '茎': '莖', '荐': '薦', '荣': '榮', '莱': '萊', '莲': '蓮', '莹': '瑩', '葱': '蔥', '蒋': '蔣', '虚': '虛',
  '虫': '蟲', '虾': '蝦', '蚀': '蝕', '蚁': '蟻', '蚂': '螞', '蚕': '蠶', '蛮': '蠻', '蜡': '蠟', '衬': '襯', '袜': '襪',
  '袭': '襲', '裤': '褲', '观': '觀', '觅': '覓', '览': '覽', '誉': '譽', '计': '計', '订': '訂', '讨': '討', '训': '訓',
  '议': '議', '讯': '訊', '讳': '諱', '讶': '訝', '讹': '訛', '讽': '諷', '设': '設', '访': '訪', '诀': '訣', '评': '評',
  '诅': '詛', '诈': '詐', '诉': '訴', '诊': '診', '词': '詞', '译': '譯', '诚': '誠', '诞': '誕', '诡': '詭', '询': '詢',
  '详': '詳', '误': '誤', '诲': '誨', '诸': '諸', '诺': '諾', '诽': '誹', '课': '課', '调': '調', '谅': '諒', '谊': '誼',
  '谋': '謀', '谍': '諜', '谎': '謊', '谐': '諧', '谓': '謂', '谚': '諺', '谜': '謎', '谣': '謠', '谦': '謙', '谨': '謹',
  '谱': '譜', '谭': '譚', '谴': '譴', '贝': '貝', '贞': '貞', '负': '負', '贡': '貢', '贤': '賢', '账': '帳', '货': '貨',
  '质': '質', '贩': '販', '贬': '貶', '贮': '貯', '贯': '貫', '贱': '賤', '贷': '貸', '贸': '貿', '费': '費', '贼': '賊',
  '贾': '賈', '贿': '賄', '资': '資', '赋': '賦', '赌': '賭', '赎': '贖', '赏': '賞', '赐': '賜', '赔': '賠', '赚': '賺',
  '赛': '賽', '赵': '趙', '趋': '趨', '践': '踐', '踪': '蹤', '躯': '軀', '轧': '軋', '轩': '軒', '轮': '輪', '轰': '轟',
  '载': '載', '轿': '轎', '较': '較', '辅': '輔', '辈': '輩', '辑': '輯', '辐': '輻', '辖': '轄', '辞': '辭', '辩': '辯',
  '辫': '辮', '辽': '遼', '达': '達', '迁': '遷', '进': '進', '违': '違', '连': '連', '迟': '遲', '逊': '遜', '递': '遞',
  '逻': '邏', '遗': '遺', '遥': '遙', '邓': '鄧', '邮': '郵', '郁': '鬱', '郑': '鄭', '酝': '醞', '酿': '釀', '针': '針',
  '钉': '釘', '钙': '鈣', '钝': '鈍', '钞': '鈔', '钟': '鐘', '钠': '鈉', '钢': '鋼', '钥': '鑰', '钦': '欽', '钧': '鈞',
  '钮': '鈕', '钳': '鉗', '钻': '鑽', '钾': '鉀', '铃': '鈴', '铅': '鉛', '铜': '銅', '铝': '鋁', '铭': '銘', '铲': '鏟',
  '铸': '鑄', '铺': '鋪', '链': '鏈', '销': '銷', '锁': '鎖', '锅': '鍋', '锈': '鏽', '锋': '鋒', '锌': '鋅', '锐': '銳',
  '锡': '錫', '锦': '錦', '键': '鍵', '锯': '鋸', '锻': '鍛', '镜': '鏡', '闭': '閉', '闰': '閏', '闸': '閘', '闺': '閨',
  '闻': '聞', '阀': '閥', '阁': '閣', '阅': '閱', '阔': '闊', '阶': '階', '陆': '陸', '陈': '陳', '险': '險', '随': '隨',
  '隐': '隱', '韩': '韓', '韵': '韻', '顶': '頂', '顷': '頃', '顺': '順', '顽': '頑', '顾': '顧', '颁': '頒', '颂': '頌',
  '预': '預', '颅': '顱', '颈': '頸', '颊': '頰', '颓': '頹', '颖': '穎', '颜': '顏', '额': '額', '颠': '顛', '飒': '颯',
  '飘': '飄', '饥': '饑', '饭': '飯', '饮': '飲', '饱': '飽', '饶': '饒', '饺': '餃', '饼': '餅', '饿': '餓', '馁': '餒',
  '馆': '館', '馋': '饞', '驭': '馭', '驰': '馳', '驱': '驅', '驳': '駁', '驴': '驢', '驶': '駛', '驻': '駐', '驼': '駝',
  '驾': '駕', '骄': '驕', '骆': '駱', '骇': '駭', '骏': '駿', '骑': '騎', '骚': '騷', '骤': '驟', '鬓': '鬢', '鲁': '魯',
  '鲜': '鮮', '鲤': '鯉', '鲸': '鯨', '鸡': '雞', '鸥': '鷗', '鸦': '鴉', '鸭': '鴨', '鸿': '鴻', '鸽': '鴿', '鹅': '鵝',
  '鹊': '鵲', '鹏': '鵬', '鹤': '鶴', '鹰': '鷹', '麦': '麥', '齿': '齒', '龄': '齡', '龟': '龜',
};

export function polishTraditionalChinese(text) {
  if (!text) return '';
  let out = '';
  for (const ch of text) {
    out += S2T_MAP[ch] || ch;
  }
  return out;
}

/**
 * Detect song's primary language across all lyric lines
 * @param {string[]} texts
 * @returns {'ja' | 'ko' | 'zh' | 'other'}
 */
export function detectSongLanguage(texts) {
  let kanaCount = 0;
  let hangulCount = 0;
  let hanziCount = 0;
  let latinCount = 0;

  for (const t of texts) {
    if (!t) continue;
    for (const ch of t) {
      if (KANA_RE.test(ch)) kanaCount++;
      else if (HANGUL_RE.test(ch)) hangulCount++;
      else if (HANZI_RE.test(ch)) hanziCount++;
      else if (LATIN_RE.test(ch)) latinCount++;
    }
  }

  if (kanaCount >= 2 && kanaCount >= hangulCount) return 'ja';
  if (hangulCount >= 2) return 'ko';
  if (hanziCount >= 4 && hanziCount >= latinCount * 0.25) return 'zh';
  return 'other';
}

export function detectLineLanguage(text, songLang) {
  if (!text) return 'other';
  if (KANA_RE.test(text)) return 'ja';
  if (HANGUL_RE.test(text)) return 'ko';
  if (HANZI_RE.test(text)) {
    return songLang === 'ja' ? 'ja' : 'zh';
  }
  return 'other';
}

/**
 * Pure offline Revised Romanization of Korean Hangul (0ms instant preview & fallback)
 */
const CHO = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const JUNG = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const JONG = ['', 'k', 'k', 'k', 'n', 'n', 'n', 't', 'l', 'l', 'm', 'l', 'l', 'l', 'l', 'l', 'm', 'p', 'p', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

export function romanizeHangulOffline(text) {
  let out = '';
  let prevWasHangul = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xAC00 && code <= 0xD7A3) {
      const idx = code - 0xAC00;
      const cho = Math.floor(idx / 588);
      const jung = Math.floor((idx % 588) / 28);
      const jong = idx % 28;
      const syl = CHO[cho] + JUNG[jung] + JONG[jong];
      if (prevWasHangul && out.length > 0 && CHO[cho] === '' && /[aeiou]$/.test(out)) {
        out += '-';
      }
      out += syl;
      prevWasHangul = true;
    } else {
      out += text[i];
      prevWasHangul = false;
    }
  }
  return out;
}

/**
 * Pure offline Japanese Kana -> Hepburn Romaji (for pure kana lines / offline fallback)
 */
const KANA_DIGRAPHS = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo', しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho', にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo', みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo', ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo', びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo', ふぁ: 'fa', ふぃ: 'fi', ふぇ: 'fe', ふぉ: 'fo',
  てぃ: 'ti', でぃ: 'di', うぃ: 'wi', うぇ: 'we', ヴぁ: 'va', ヴぃ: 'vi', ヴぇ: 've', ヴぉ: 'vo',
};
const KANA_SINGLE = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'o', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
  ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o',
  ゃ: 'ya', ゅ: 'yu', ょ: 'yo', ヴ: 'vu',
};

export function romanizeKanaOffline(text) {
  // Convert Katakana -> Hiragana first
  const hira = text.replace(/[\u30A1-\u30F6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  let out = '';
  for (let i = 0; i < hira.length; i++) {
    const ch = hira[i];
    if (ch === 'っ') {
      const next = KANA_DIGRAPHS[hira.slice(i + 1, i + 3)] || KANA_SINGLE[hira[i + 1]] || '';
      if (next && /^[bcdfghjklmnpqrstvwxyz]/.test(next)) {
        out += next[0] === 'c' ? 't' : next[0];
      }
      continue;
    }
    if (ch === 'ー') {
      const lastVowel = out.match(/[aeiou]$/);
      if (lastVowel) out += lastVowel[0];
      continue;
    }
    const di = KANA_DIGRAPHS[hira.slice(i, i + 2)];
    if (di) {
      out += di;
      i++;
      continue;
    }
    out += KANA_SINGLE[ch] ?? ch;
  }
  return out;
}

/**
 * Enrich lyric lines with Traditional Chinese translation + JP/KR/ZH romanization.
 * Streams updates batch-by-batch via onUpdate(lineIndex, { translation, romanization })
 * and caches completed songs in localStorage.
 */
export async function enrichLyrics(cacheKey, lines, { signal, onUpdate }) {
  if (!lines || lines.length === 0) return { songLang: 'other' };

  const texts = lines.map((l) => l.text);
  const songLang = detectSongLanguage(texts);

  // 1. Check localStorage cache first (instant!)
  const cached = readSongCache(cacheKey);
  if (cached && Array.isArray(cached.items) && cached.items.length === lines.length) {
    cached.items.forEach((item, idx) => {
      lines[idx].translation = item.t || '';
      lines[idx].romanization = item.r || '';
      onUpdate?.(idx, { translation: lines[idx].translation, romanization: lines[idx].romanization });
    });
    return { songLang: cached.songLang || songLang, fromCache: true };
  }

  // 2. Apply instant offline Hangul / pure-Kana romanization immediately while network runs
  for (let i = 0; i < lines.length; i++) {
    const lineLang = detectLineLanguage(lines[i].text, songLang);
    if (lineLang === 'ko') {
      const instant = romanizeHangulOffline(lines[i].text);
      lines[i].romanization = instant;
      onUpdate?.(i, { romanization: instant });
    } else if (lineLang === 'ja' && !HANZI_RE.test(lines[i].text)) {
      const instant = romanizeKanaOffline(lines[i].text);
      lines[i].romanization = instant;
      onUpdate?.(i, { romanization: instant });
    }
  }

  // 3. Build unified song-language batches (prevents interspersed English lines from fracturing JP/KR batches)
  const batches = buildOrderedBatches(lines, songLang);

  const processBatch = async (batch) => {
    if (signal?.aborted) return;
    try {
      const results = await fetchGoogleGtxBatch(batch.sl, batch.items, signal);
      for (const { index, lineLang, translation, romanization } of results) {
        if (signal?.aborted) return;
        const orig = lines[index].text.trim();

        let finalTrans = polishTraditionalChinese(translation || '').trim();
        let finalRom = (romanization || '').trim();

        // Clean redundant identical translation for Traditional Chinese songs
        if (lineLang === 'zh') {
          const origCompact = orig.replace(/\s+/g, '');
          const transCompact = finalTrans.replace(/\s+/g, '');
          if (origCompact === transCompact) {
            finalTrans = '';
          }
        }

        // Only keep romanization for JP, KR, ZH lines (not pure English lines)
        if (lineLang === 'other') {
          finalRom = '';
        }

        // Fall back to offline romanizer if GTX returned empty romaji for KR/Kana
        if (!finalRom && lineLang === 'ko') {
          finalRom = romanizeHangulOffline(orig);
        } else if (!finalRom && lineLang === 'ja' && !HANZI_RE.test(orig)) {
          finalRom = romanizeKanaOffline(orig);
        }

        lines[index].translation = finalTrans;
        lines[index].romanization = finalRom;
        onUpdate?.(index, { translation: finalTrans, romanization: finalRom });
      }
    } catch (err) {
      if (err?.name === 'AbortError' || signal?.aborted) return;
    }
  };

  // Prioritize first batch immediately for instant above-the-fold feedback, then run remaining with concurrency=3
  if (batches.length > 0 && !signal?.aborted) {
    await processBatch(batches[0]);
  }
  let cursor = 1;
  const worker = async () => {
    while (cursor < batches.length && !signal?.aborted) {
      const idx = cursor++;
      await processBatch(batches[idx]);
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  if (signal?.aborted) return { songLang, aborted: true };

  writeSongCache(cacheKey, {
    songLang,
    items: lines.map((l) => ({ t: l.translation || '', r: l.romanization || '' })),
  });

  return { songLang, fromCache: false };
}

function buildOrderedBatches(lines, songLang) {
  const batches = [];
  const primarySl = songLang === 'ja' ? 'ja' : songLang === 'ko' ? 'ko' : songLang === 'zh' ? 'zh-CN' : 'auto';
  let current = null;
  let currentCharLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const text = (lines[i].text || '').trim();
    if (!text) continue;
    const lineLang = detectLineLanguage(text, songLang);
    // Keep English ('other') lines inside the primary JP/KR/ZH batch so we don't fracture batches!
    const batchSl =
      lineLang === 'other'
        ? primarySl
        : lineLang === 'ja'
          ? 'ja'
          : lineLang === 'ko'
            ? 'ko'
            : 'zh-CN';

    const shouldStartNew =
      !current ||
      current.sl !== batchSl ||
      current.items.length >= 14 ||
      currentCharLen + text.length > 480;

    if (shouldStartNew) {
      current = { sl: batchSl, items: [] };
      batches.push(current);
      currentCharLen = 0;
    }

    current.items.push({ index: i, text, lineLang });
    currentCharLen += text.length + 8;
  }

  return batches;
}

async function fetchGoogleGtxBatch(sl, items, signal) {
  const queryText = items.map((it, localIdx) => `⟨${localIdx}⟩ ${it.text}`).join('\n');
  const params = new URLSearchParams();
  params.append('client', 'gtx');
  params.append('sl', sl);
  params.append('tl', 'zh-TW');
  params.append('dt', 't');
  params.append('dt', 'rm');
  params.append('q', queryText);

  const res = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`, {
    signal,
  });
  if (!res.ok) throw new Error(`GTX HTTP ${res.status}`);

  const data = await res.json();
  const blocks = Array.isArray(data?.[0]) ? data[0] : [];

  let fullTrans = '';
  let fullSrcRom = '';

  for (const seg of blocks) {
    if (!Array.isArray(seg)) continue;
    if (typeof seg[0] === 'string') {
      fullTrans += seg[0];
    } else if (seg[0] === null && typeof seg[3] === 'string') {
      fullSrcRom += seg[3];
    }
  }

  const transMap = splitByMarkers(fullTrans, items.length);
  const romMap = splitByMarkers(fullSrcRom, items.length);

  return items.map((it, localIdx) => ({
    index: it.index,
    lineLang: it.lineLang,
    translation: transMap.get(localIdx) || '',
    romanization: romMap.get(localIdx) || '',
  }));
}

/**
 * Split marked batch output back into exact 0..N-1 line slots,
 * resilient to Google adding spaces inside markers like "⟨0 ⟩".
 */
function splitByMarkers(str, expectedCount) {
  const map = new Map();
  if (!str) return map;

  const markerRe = /⟨\s*(\d+)\s*⟩/g;
  const hits = [];
  let m;
  while ((m = markerRe.exec(str)) !== null) {
    hits.push({ idx: parseInt(m[1], 10), start: m.index, end: markerRe.lastIndex });
  }

  if (hits.length === 0) {
    // Fallback: line-by-line split
    const fallbackLines = str.split(/\r?\n/);
    for (let i = 0; i < Math.min(expectedCount, fallbackLines.length); i++) {
      map.set(i, fallbackLines[i].trim());
    }
    return map;
  }

  for (let i = 0; i < hits.length; i++) {
    const start = hits[i].end;
    const end = i + 1 < hits.length ? hits[i + 1].start : str.length;
    const segment = str.slice(start, end).replace(/\s+/g, ' ').trim();
    map.set(hits[i].idx, segment);
  }

  return map;
}

export function hashLyricsKey(idOrSeed, plainText) {
  let h = 2166136261;
  const s = `${idOrSeed || ''}|${(plainText || '').slice(0, 600)}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `k_${(h >>> 0).toString(36)}`;
}

function readSongCache(key) {
  if (!key) return null;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw);
    return store[key] || null;
  } catch {
    return null;
  }
}

function writeSongCache(key, value) {
  if (!key) return;
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    const store = raw ? JSON.parse(raw) : {};
    store[key] = { ...value, ts: Date.now() };

    const keys = Object.keys(store);
    if (keys.length > MAX_CACHE_SONGS) {
      keys
        .sort((a, b) => (store[a].ts || 0) - (store[b].ts || 0))
        .slice(0, keys.length - MAX_CACHE_SONGS)
        .forEach((oldKey) => delete store[oldKey]);
    }
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors
  }
}

function delay(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });
}
