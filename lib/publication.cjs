'use strict';

// Explicit output fields keep internal notes, identities and local paths out of reader data.
module.exports = function publication({app,db,productDetail,caseDetail,companyDetail,buildLivePreviewContent,loadPublishedTemplate}) {
  function asset(id,kind) {
    if (!id) return null;
    const row=db.prepare('SELECT id,originalName,size,mime,sha256 FROM assets WHERE id=?').get(id);
    return row ? {...row,kind,path:'/api/files/'+encodeURIComponent(row.id),downloadable:false} : null;
  }
  app.get('/productbook-mobile/data.json', async (req,reply) => {
    reply.header('cache-control','no-store');
    const book=loadPublishedTemplate();
    const company=companyDetail();
    if(company.name) book.company={
      name:company.name,logoRef:asset(company.brandLogoAssetId,'image'),intro:company.intro,
      serviceScope:company.serviceScope,capabilities:company.capabilities,qualifications:[],
      contact:{phone:company.contactPhone,email:company.contactEmail,website:company.website}
    };
    const categories=db.prepare('SELECT id,name,parentId,sort FROM categories ORDER BY sort,name').all();
    const groups=new Map(categories.map(row=>[row.id,row]));
    const used=new Set();
    const published=db.prepare("SELECT id FROM products WHERE status='published' ORDER BY updatedAt DESC,modelCode").all();
    const cases=db.prepare("SELECT id FROM project_cases WHERE publishStatus='published' ORDER BY sort,name").all();
    const pids=new Set(published.map(row=>row.id)), cids=new Set(cases.map(row=>row.id));
    book.products=published.map(({id})=>{
      const detail=productDetail(id);
      const p=buildLivePreviewContent(id).products[0];
      if(!p.model?.glbRef || !p.model.assembly) p.model=null;
      else p.model.hasStep=false;
      const visited=new Set();
      for(let c=groups.get(p.categoryId);c&&!visited.has(c.id);c=groups.get(c.parentId)){
        visited.add(c.id);
        used.add(c.id);
        p.breadcrumb.unshift(c.name);
      }
      p.parameters=detail.parameters.map(({name,valueText,unit,groupName,sort})=>({name,value:valueText,unit,group:groupName,sort}));
      p.documents=detail.documents.map(({id,name,kind,lang,version,sort,assetId})=>({
        id,name,kind,lang,version,sort,previewRef:asset(assetId,'document'),originalRef:null,originalDownloadable:false
      })).filter(d=>d.previewRef);
      p.posters=detail.posters.map(({id,originalName,sort,assetId,mime})=>({
        id,originalName,sort,kind:mime==='application/pdf'?'pdf':'image',previewRef:asset(assetId,'poster'),downloadable:false
      })).filter(d=>d.previewRef);
      p.relatedCaseIds=detail.caseIds.filter(cid=>cids.has(cid));
      p.demoFlag=id.startsWith('demo-');
      if(detail.price){
        const {priceType,amountMinor,amountMaxMinor,currency,priceUnit,taxInclusive}=detail.price;
        p.price={type:priceType,amountMinor,amountMaxMinor,currency,priceUnit,taxInclusive,configDesc:'',validFrom:null,validTo:null};
      }
      return p;
    });
    book.cases=cases.map(({id})=>{
      const c=caseDetail(id);
      return {id,name:c.name,coverRef:asset(c.coverAssetId,'cover'),industry:c.industry,tags:c.tags,
        summary:c.summary,requirement:c.customerRequirement,difficulty:c.engineeringDifficulty,solution:c.solution,
        delivery:c.deliveryContent,stage:c.stage,media:[],demoFlag:c.demoFlag,
        relatedProductIds:c.products.map(p=>p.id).filter(pid=>pids.has(pid))};
    });
    book.categories=categories.filter(c=>used.has(c.id));
    book.rootCategoryIds=book.categories.filter(c=>!c.parentId).map(c=>c.id);
    return book;
  });
};
