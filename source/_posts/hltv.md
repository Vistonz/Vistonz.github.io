---
title: "Python 编写的HLTV网站选手数据页面爬取脚本"
date: 2024-07-23 16:31:57
updated: 2024-07-24 14:36:31.390
tags:
  - Codes
  - Games
---

<style>
pre {
  overflow-y: auto;
  max-height: 600px;
}
</style>

```cpp
what can i say
hltv out
```

### 1.环境说明

代码使用的环境为vscode+conda，python版本为3.11，环境配置参照其他博主写的安装教程安装即可。<br>本代码使用了 Undetected\_chromedriver用于绕开hltv的clloudflare反爬， 可以直接在终端使用`conda install conda-forge::undetected-chromedriver`安装插件。<br>本代码使用了 openpyxl用于生成选手数据表格 ， 可以直接在终端使用`conda install anaconda::openpyxl`安装插件。

### 2.代码介绍

首先介绍一下这个undetected\_Chormedriver.它的使用方法和Selenium十分类似，但是有着更加出色的反爬虫能力。

```py
#对于想要获得源码的人来说，只需要这几行就够了
driver = uc.Chrome() 
driver.get("网址") 
content = driver.page_source
```

首先是导入部分和插件的基础设置：

```py
import re 
import os 
from openpyxl import Workbook
import undetected_chromedriver as uc
import time

wb = Workbook()
ws = wb.active
driver = uc.Chrome()
```

然后是一个可以更改的初始状态区，用于列出需要筛选的赛事

```py
webfront="https://www.hltv.org/stats/players"#默认头，无需更改
#赛事筛选，在hltv筛选器中筛选后复制？之后的文字
eventfilter="?startDate=all&event=7732&event=7552&event=7551&event=7435&event=7258&event=7578&event=7261&event=7260&event=7259&event=7577&event=7148&event=7437&event=7440&event=7755&event=7438&event=7475&event=7485"
keyword = ">" #用于清除rating和name之前的一些多余字符
supereliteevent = ["&event=7435","&event=7148"] #手动添加超级精英赛事编号，按照格式
eliteevent = ["&event=7732"]  #手动添加精英赛事编号，按照格式
bigevent = ["&event=7437","&event=7440","&event=7438","&event=7485"] #手动添加大型赛事编号，按照格式
supereliteeventplayoff = ["&startDate=2024-02-09&endDate=2024-02-12","&startDate=2024-03-28&endDate=2024-04-02"] #用于筛选淘汰赛
eliteeventplayoff = ["&startDate=2024-07-18&endDate=2024-07-22&bestOfX=BestOf3"] #石油杯比较特殊，淘汰赛和小组赛在同一天，所以用bo3筛选
bigeventplayoff = ["&startDate=2024-04-11&endDate=2024-04-14","&startDate=2024-05-09&endDate=2024-05-13","&startDate=2024-05-31&endDate=2024-06-03","&startDate=2024-06-15&endDate=2024-06-17"] #大型赛事淘汰赛
#用于填写表格的第一行
description = ["选手ID","图池数","rating","rounds","CTrating","Trating","首杀尝试","首杀成功","首杀rating","手枪局rating","DPR","KAST","IMPACT","ADR","KPR","map vs top5","rating vs top5","map vs top10","rating vs top10","首杀次数","0kill","1kill","2kill","3kill","4kill","5kill","0.85+","1.00+","1.15+","1.30+","1v1","1v2","1v3","1v4","1v5","big event map","big event rating","elite event map","elite event rating","superelite event map","supereliteevent rating","big event playoff map","big event playoff rating","elite event playoff map","elite event playoff rating","superelite event playoff map","superelite event playoff rating","win map rating"]
ws.append(description) #上传表格的第一行
minMapCountfilter="&minMapCount=45" # 图池数筛选器，更改数字使用
minrating = 1.09 #大于此数的选手rating纳入统计
file_path = os.path.join("E:\\hltv", "rating.xlsx") #表格文件保存路径，根据需要更改
```

之后就是列表整体数据的爬取时间~

```py
# 普通rating，图池
driver.get(webfront+eventfilter+minMapCountfilter) 
time.sleep(5.3547) #可加可不加，加了提前点不需要rookie爬的会快一些
content = driver.page_source 
Name = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Mapcount = re.findall('</span></td>\n                    <td class="statsDetail">(.*?)</td>',content)
Rating = re.findall('class="ratingCol(.*?)</td>',content)
Id = re.findall('<a href="/stats/players(.*?)" data-tooltip-id="uniqueTooltipId',content)
Rounds = re.findall('<td class="statsDetail gtSmartphone-only">(.*?)</td>',content)
#名字和rating的数据清理
tempzz = 0
while tempzz < len(Name):
    Name[tempzz]=Name[tempzz].split(keyword, 1)[-1].strip()
    Rating[tempzz]=Rating[tempzz].split(keyword, 1)[-1].strip()
    tempzz = tempzz + 1
```

解释一下为什么需要后面的这个while循环：hltv会生成一个uniquetooltipid，这个ID会随着每一次进入网页而变化。我们通过这种方式将以只后数据前的`>`作为指针，切断之前的所有字符，从而得到一个美丽的数据。

接下来的T方rating和CT方rating同上述如出一辙。

```py
#CT
driver.get(webfront+eventfilter+"&side=COUNTER_TERRORIST"+minMapCountfilter) 
content = driver.page_source
CTname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
CTrating = re.findall('class="ratingCol(.*?)</td>',content)

#T
driver.get(webfront+eventfilter+"&side=TERRORIST"+minMapCountfilter) 
content = driver.page_source
Tname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Trating = re.findall('class="ratingCol(.*?)</td>',content)
```

然后是首杀。这里首杀会爬取到表格中其他的数据，因而在爬出的数据中筛选一下：

```py
#openingkill
driver.get(webfront+"/openingkills"+eventfilter+minMapCountfilter)
content = driver.page_source
ok = re.findall('class="statsDetail">(.*?)</td>',content)
Openingkillrating = re.findall('class="ratingCol(.*?)</td>',content)
Openingkillname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
count=0
Openingkillattempts=[]
Openingkillsuccess=[]
# 筛选数据
for i in ok:
    if count%4 == 2:
        Openingkillattempts.append(i)
    if count%4 == 3:
        Openingkillsuccess.append(i)
    count+=1
```

手枪局的爬取也毫无亮点。

```py
#手枪局
driver.get(webfront+"/pistols"+eventfilter+minMapCountfilter) 
content = driver.page_source
Pistolname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Pistolrating = re.findall('class="ratingCol(.*?)</td>',content)
```

这里的数据其实也是“不干净的”，但是我们可以在录入之时在将他洗干净，所以Never mind.<br>然后就是Big event。HLTV提供了Big event的筛子，可以直接放心使用。为此我们在打开网址中加入`&matchType=BigEvents`。

```py
#Bigevent
driver.get(webfront+eventfilter+"&matchType=BigEvents"+"&minMapCount=0")
content = driver.page_source
Bigeventname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Bigeventmap = re.findall('</span></td>\n                    <td class="statsDetail">(.*?)</td>',content)
Bigeventrating = re.findall('class="ratingCol(.*?)</td>',content)
```

supereliteevent 和 eliteevent 就没有这么简单了：我们需要定制filter为其使用。遍历时将这些条件都填充入网址中：

```py
#Supereliteevent
tempfilter = "?startDate=all"
for i in supereliteevent:
    tempfilter = tempfilter + i
driver.get(webfront+tempfilter+"&minMapCount=0")
content = driver.page_source
Supereliteeventname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Supereliteeventmap = re.findall('</span></td>\n                    <td class="statsDetail">(.*?)</td>',content)
Supereliteeventrating = re.findall('class="ratingCol(.*?)</td>',content)

#Eliteevent
for i in eliteevent:
    tempfilter = tempfilter + i
driver.get(webfront+tempfilter+"&minMapCount=0")
content = driver.page_source
Eliteeventname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
Eliteeventmap = re.findall('</span></td>\n                    <td class="statsDetail">(.*?)</td>',content)
Eliteeventrating = re.findall('class="ratingCol(.*?)</td>',content)
```

接下来是最令人头痛的淘汰赛。由于HLTV没有给出筛选选项，因此我们只能退而求其次使用time filter筛选出淘汰赛的日期。<br>`然后就发现电竞世界杯小组赛淘汰赛同一天开打，只能使用BO3筛选。下次小组赛都是BO3的话就只能爬单场比赛了qwq`

```py
#supereliteeventplayoff
Supereliteeventplayoffname = []
Supereliteeventplayoffmap = []
Supereliteeventplayoffratingsum = []
Supereliteeventplayoffrounds = []

for i,j in zip(supereliteevent,supereliteeventplayoff):
    driver.get(webfront+"?"+i+j)
    content = driver.page_source
    supereliteeventplayofftempname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
    supereliteeventplayofftempmap = re.findall('<td class="statsDetail">(.*?)</td>',content)
    supereliteeventplayoffrating = re.findall('class="ratingCol(.*?)</td>',content)
    supereliteeventplayoffrounds = re.findall('<td class="statsDetail gtSmartphone-only">(.*?)</td>',content)
    supereliteeventplayoffmap = []
    supereliteeventplayoffname = []
    tempzz2 = 0
    while tempzz2 <len(supereliteeventplayofftempmap):
        if tempzz2 ==0 or tempzz2%2==0:
            supereliteeventplayoffmap.append(supereliteeventplayofftempmap[tempzz2])
            supereliteeventplayoffname.append(supereliteeventplayofftempname[tempzz2])
        tempzz2 =tempzz2+1
    tempzz2 = 0
    while tempzz2 < len(supereliteeventplayoffname):
        supereliteeventplayoffname[tempzz2]=supereliteeventplayoffname[tempzz2].split(keyword, 1)[-1].strip()
        supereliteeventplayoffrating[tempzz2]=supereliteeventplayoffrating[tempzz2].split(keyword, 1)[-1].strip()
        tempzz2 = tempzz2 + 1
    for name1,map1,rating1,round1 in zip(supereliteeventplayoffname,supereliteeventplayoffmap,supereliteeventplayoffrating,supereliteeventplayoffrounds):
        #过滤异常数据
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        belong = 0
        tempzz1 = 0
        while tempzz1 < len(Supereliteeventplayoffname):
            if Supereliteeventplayoffname[tempzz1] == name1:
                Supereliteeventplayoffmap[tempzz1] = Supereliteeventplayoffmap[tempzz1] + float(map1)
                Supereliteeventplayoffratingsum[tempzz1] = Supereliteeventplayoffratingsum[tempzz1] + (float(rating1) * float(round1))
                Supereliteeventplayoffrounds[tempzz1] = Supereliteeventplayoffrounds[tempzz1] + float(round1)
                belong = 1
                break
            tempzz1 = tempzz1 + 1
        if belong == 0:
            Supereliteeventplayoffname.append(name1)
            Supereliteeventplayoffmap.append(float(map1))
            Supereliteeventplayoffratingsum.append(float(round1)*float(rating1))
            Supereliteeventplayoffrounds.append(float(round1))

#eliteeventplayoff
tempzz3 = 0
Eliteeventplayoffname = []
Eliteeventplayoffmap = []
Eliteeventplayoffratingsum = []
Eliteeventplayoffrounds = []
while tempzz3 < len(Supereliteeventplayoffname):
    Eliteeventplayoffname.append(Supereliteeventplayoffname[tempzz3])
    Eliteeventplayoffmap.append(Supereliteeventplayoffmap[tempzz3])
    Eliteeventplayoffratingsum.append(Supereliteeventplayoffratingsum[tempzz3])
    Eliteeventplayoffrounds.append(Supereliteeventplayoffrounds[tempzz3])
    tempzz3 = tempzz3 + 1
tempzz3 = 0
for i,j in zip(eliteevent,eliteeventplayoff):
    driver.get(webfront+"?"+i+j)
    content = driver.page_source
    eliteeventplayofftempname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
    eliteeventplayofftempmap = re.findall('<td class="statsDetail">(.*?)</td>',content)
    eliteeventplayoffrating = re.findall('class="ratingCol(.*?)</td>',content)
    eliteeventplayoffrounds = re.findall('<td class="statsDetail gtSmartphone-only">(.*?)</td>',content)
    eliteeventplayoffmap = []
    eliteeventplayoffname = []
    tempzz2 = 0
    while tempzz2 <len(eliteeventplayofftempmap):
        if tempzz2 ==0 or tempzz2%2==0:
            eliteeventplayoffmap.append(eliteeventplayofftempmap[tempzz2])
            eliteeventplayoffname.append(eliteeventplayofftempname[tempzz2])
        tempzz2 =tempzz2+1
    tempzz2 = 0
    while tempzz2 < len(eliteeventplayoffname):
        eliteeventplayoffname[tempzz2]=eliteeventplayoffname[tempzz2].split(keyword, 1)[-1].strip()
        eliteeventplayoffrating[tempzz2]=eliteeventplayoffrating[tempzz2].split(keyword, 1)[-1].strip()
        tempzz2 = tempzz2 + 1
    for name1,map1,rating1,round1 in zip(eliteeventplayoffname,eliteeventplayoffmap,eliteeventplayoffrating,eliteeventplayoffrounds):
        #过滤异常数据
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        belong = 0
        tempzz1 = 0
        while tempzz1 < len(Eliteeventplayoffname):
            if Eliteeventplayoffname[tempzz1] == name1:
                Eliteeventplayoffmap[tempzz1] = Eliteeventplayoffmap[tempzz1] + float(map1)
                Eliteeventplayoffratingsum[tempzz1] = Eliteeventplayoffratingsum[tempzz1] + (float(rating1) * float(round1))
                Eliteeventplayoffrounds[tempzz1] = Eliteeventplayoffrounds[tempzz1] +float(round1)
                belong = 1
                break
            tempzz1 = tempzz1 + 1
        if belong == 0:
            Eliteeventplayoffname.append(name1)
            Eliteeventplayoffmap.append(float(map1))
            Eliteeventplayoffratingsum.append(float(round1)*float(rating1))
            Eliteeventplayoffrounds.append(float(round1))

#Bigeventplayoff
tempzz3 = 0
Bigeventplayoffname = []
Bigeventplayoffmap = []
Bigeventplayoffratingsum = []
Bigeventplayoffrounds = []
while tempzz3 < len(Eliteeventplayoffname):
    Bigeventplayoffname.append(Eliteeventplayoffname[tempzz3])
    Bigeventplayoffmap.append(Eliteeventplayoffmap[tempzz3])
    Bigeventplayoffratingsum.append(Eliteeventplayoffratingsum[tempzz3])
    Bigeventplayoffrounds.append(Eliteeventplayoffrounds[tempzz3])
    tempzz3 = tempzz3 +1
tempzz3 = 0
for i,j in zip(bigevent,bigeventplayoff):
    driver.get(webfront+"?"+i+j)
    content = driver.page_source
    bigeventplayofftempname = re.findall('data-tooltip-id="uniqueTooltipId-(.*?)</a></td>',content)
    bigeventplayofftempmap = re.findall('<td class="statsDetail">(.*?)</td>',content)
    bigeventplayoffrating = re.findall('class="ratingCol(.*?)</td>',content)
    bigeventplayoffrounds = re.findall('<td class="statsDetail gtSmartphone-only">(.*?)</td>',content)
    bigeventplayoffmap = []
    bigeventplayoffname = []
    tempzz2 = 0
    while tempzz2 <len(bigeventplayofftempmap):
        if tempzz2 ==0 or tempzz2%2==0:
            bigeventplayoffmap.append(bigeventplayofftempmap[tempzz2])
            bigeventplayoffname.append(bigeventplayofftempname[tempzz2])
        tempzz2 =tempzz2+1
    tempzz2 = 0
    while tempzz2 < len(bigeventplayoffname):
        bigeventplayoffname[tempzz2]=bigeventplayoffname[tempzz2].split(keyword, 1)[-1].strip()
        bigeventplayoffrating[tempzz2]=bigeventplayoffrating[tempzz2].split(keyword, 1)[-1].strip()
        tempzz2 = tempzz2 + 1
    for name1,map1,rating1,round1 in zip(bigeventplayoffname,bigeventplayoffmap,bigeventplayoffrating,bigeventplayoffrounds):
        #过滤异常数据
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        belong = 0
        tempzz1 = 0
        while tempzz1 < len(Bigeventplayoffname):
            if Bigeventplayoffname[tempzz1] == name1:                
                Bigeventplayoffmap[tempzz1] = Bigeventplayoffmap[tempzz1] + float(map1)
                Bigeventplayoffratingsum[tempzz1] = Bigeventplayoffratingsum[tempzz1] + (float(rating1) * float(round1))
                Bigeventplayoffrounds[tempzz1] = Bigeventplayoffrounds[tempzz1] +float(round1)
                belong = 1
                break
            tempzz1 = tempzz1 + 1
        if belong == 0:
            Bigeventplayoffname.append(name1)
            Bigeventplayoffmap.append(float(map1))
            Bigeventplayoffratingsum.append(float(rating1)*float(round1))
            Bigeventplayoffrounds.append(float(round1))
```

接下来统计选手个人页面数据。先是一些简单的加入上传列表：

```py
#选手个人数据统计和打印
for name,mapcount,rating,id,rounds in zip(Name,Mapcount,Rating,Id,Rounds):
    #加入选手姓名，图池数，rating，回合数（用于计算）
    row = [name,mapcount,rating,rounds]
    ratingnum = float(rating)
    if ratingnum <= minrating:
        break
    #上传CTrating
    for name1,rating1 in zip(CTname,CTrating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(rating1)
            break
    #上传Trating
    for name1,rating1 in zip(Tname,Trating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(rating1)
            break
    #上传首杀相关数据（回合首杀在选手个人页面中）
    for openingkillname,openingkillattempts,openingkillsuccess,openingkillrating in zip(Openingkillname,Openingkillattempts,Openingkillsuccess,Openingkillrating):
        openingkillname=openingkillname.split(keyword, 1)[-1].strip()
        openingkillrating=openingkillrating.split(keyword, 1)[-1].strip()
        if openingkillname == name:
            row.append(openingkillattempts)
            row.append(openingkillsuccess)
            row.append(openingkillrating)
            break
    #上传手枪局rating
    for name1,rating1 in zip(Pistolname,Pistolrating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(rating1)
            break
```

完事了之后直接进入选手个人数据页面。`这里又有两个小事故。第一个是忘记html里面符号的变换了，还有910这个人的ID全是数字，害得我不得不重写了一个pattern...`

```py
#网址清理，用于进入选手个人界面
    statsuffix = id.replace('amp;','')
    driver.get(webfront+statsuffix)
    content = driver.page_source
    #获取选手面板数据，rating已经统计不被需要
    Playerstatform=re.findall('class="summaryStatBreakdownDataValue">(.*?)</div>',content)
    DPR = Playerstatform[1]
    row.append(DPR)
    KAST = Playerstatform[2]
    row.append(KAST)
    IMPACT = Playerstatform[3]
    row.append(IMPACT)
    ADR = Playerstatform[4]
    row.append(ADR)
    KPR = Playerstatform[5]
    row.append(KPR)
    #统计选手对阵top5数据
    VStop5maplist =   re.findall('vs top 5 opponents</div>\n                      <div class="rating-maps">(.*?)</div>',content)
    VStop5map = VStop5maplist[0]
    VStop5map = VStop5map.replace('(','')
    VStop5map = VStop5map.replace(' maps)','')
    row.append(VStop5map)
    VStop5rating = re.findall('<div class="rating-value">(.*?)</div>\n                      <div class="rating-description">vs top 5 opponents',content)
    row.append(VStop5rating[0])
    #统计选手对阵top10数据
    VStop10maplist = re.findall('vs top 10 opponents</div>\n                      <div class="rating-maps">(.*?)</div>',content)
    VStop10map = VStop10maplist[0]
    VStop10map = VStop10map.replace('(','')
    VStop10map = VStop10map.replace(' maps)','')
    row.append(VStop10map)
    VStop10rating = re.findall('<div class="rating-value">(.*?)</div>\n                      <div class="rating-description">vs top 10 opponents',content)
    row.append(VStop10rating[0])
```

接着是individual界面，统计回合击杀和场均首杀：

```py
#进入individual界面，统计首杀数和回合击杀
    driver.get(webfront+"/individual"+statsuffix)
    content = driver.page_source
    openingkills = re.findall('Total opening kills</span><span>(.*?)</span></div>',content)
    row.append(openingkills[0])
    round0kill = re.findall('0 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round0kill[0])
    round1kill = re.findall('1 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round1kill[0])
    round2kill = re.findall('2 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round2kill[0])
    round3kill = re.findall('3 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round3kill[0])
    round4kill = re.findall('4 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round4kill[0])
    round5kill = re.findall('5 kill rounds</span><span>(.*?)</span></div>',content)
    row.append(round5kill[0])
```

接着是matches界面，统计rating相关的稳定性和获胜地图rating。

```py
#进入match界面，统计对局的小局rating和获胜地图rating
    driver.get(webfront+"/matches"+statsuffix)
    content = driver.page_source

    singlemaprating = re.findall('data-sort-column-key="rating">(.*?)</td>',content)
    singlemapround = re.findall(r'</span></a><span> \((.*?)\)</span></div>',content)
    singlemapwinround = 0
    singlemapwinrating = 0
    ratingabove085 = 0
    ratingabove100 = 0
    ratingabove115 = 0
    ratingabove130 = 0
    tempzz4 = 0
    for i in singlemaprating:
        rating1 = float(i)
        if float(singlemapround[2*tempzz4]) > float(singlemapround[2*tempzz4+1]) :
            totalround = float(singlemapround[2*tempzz4]) + float(singlemapround[2*tempzz4+1])
            singlemapwinround = singlemapwinround + totalround 
            singlemapwinrating = singlemapwinrating + (totalround * rating1)
        if rating1 >= 0.85:
            ratingabove085 += 1
        if rating1 >= 1:
            ratingabove100 += 1
        if rating1 >= 1.15:
            ratingabove115 += 1
        if rating1 >= 1.30:
            ratingabove130 += 1 
        tempzz4 = tempzz4 + 1
    row.append(ratingabove085)
    row.append(ratingabove100)
    row.append(ratingabove115)
    row.append(ratingabove130)
```

然后是clutch页面。这个页面的网址跟前面都不太一样，所以需要一个pattern。

```py
#统计选手残局获胜次数
    pattern = r"(/[0-9]+)"
    driver.get(webfront+"/clutches"+re.sub(pattern,r'\1'+"/1on1",statsuffix,1))
    content = driver.page_source
    clutch1v1win = re.findall('<div class="value">(.*?)</div>',content)
    row.append(clutch1v1win[0])
    driver.get(webfront+"/clutches"+re.sub(pattern,r'\1'+"/1on2",statsuffix,1))
    content = driver.page_source
    clutch1v2win = re.findall('<div class="value">(.*?)</div>',content)
    row.append(clutch1v2win[0])
    driver.get(webfront+"/clutches"+re.sub(pattern,r'\1'+"/1on3",statsuffix,1))
    content = driver.page_source
    clutch1v3win = re.findall('<div class="value">(.*?)</div>',content)
    row.append(clutch1v3win[0])
    driver.get(webfront+"/clutches"+re.sub(pattern,r'\1'+"/1on4",statsuffix,1))
    content = driver.page_source
    clutch1v4win = re.findall('<div class="value">(.*?)</div>',content)
    row.append(clutch1v4win[0])
    driver.get(webfront+"/clutches"+re.sub(pattern,r'\1'+"/1on5",statsuffix,1))
    content = driver.page_source
    clutch1v5win = re.findall('<div class="value">(.*?)</div>',content)
    row.append(clutch1v5win[0])
```

然后是上传没有上传的bigevent等数据。

```py
#上传bigevent等数据
    ishere = 0
    for name1,map1,rating1 in zip(Bigeventname,Bigeventmap,Bigeventrating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    ishere = 0
    for name1,map1,rating1 in zip(Eliteeventname,Eliteeventmap,Eliteeventrating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    ishere = 0
    for name1,map1,rating1 in zip(Supereliteeventname,Supereliteeventmap,Supereliteeventrating):
        name1=name1.split(keyword, 1)[-1].strip()
        rating1=rating1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    ishere = 0
    for name1,map1,rating1,round1 in zip(Bigeventplayoffname,Bigeventplayoffmap,Bigeventplayoffratingsum,Bigeventplayoffrounds):
        name1=name1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1/round1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    ishere = 0
    for name1,map1,rating1,round1 in zip(Eliteeventplayoffname,Eliteeventplayoffmap,Eliteeventplayoffratingsum,Eliteeventplayoffrounds):
        name1=name1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1/round1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    ishere = 0
    for name1,map1,rating1,round1 in zip(Supereliteeventplayoffname,Supereliteeventplayoffmap,Supereliteeventplayoffratingsum,Supereliteeventplayoffrounds):
        name1=name1.split(keyword, 1)[-1].strip()
        if name1 == name:
            row.append(map1)
            row.append(rating1/round1)
            ishere = 1
            break
    if ishere ==0:
        row.append(0)
        row.append("NAN")
    row.append(singlemapwinrating/singlemapwinround) #后加的上传获胜地图rating
    print(row) #用于测试
    ws.append(row) #在表格中打印
```

最后表存一下，关闭游览器，大功告成。

```py
#保存表格
wb.save(file_path)
# 关闭浏览器 
driver.close()            
driver.quit()
```

**如果对你有帮助的话，欢迎留言**
