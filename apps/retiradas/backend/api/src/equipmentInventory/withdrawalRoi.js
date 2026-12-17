module.exports=function withdrawalRoi(count,recovered,valued){
 const unit=55;
 const cost=count*unit;
 const value=cost&&valued?Math.round((recovered-cost)*10000/cost)/100:null;
 return {
  costs:{status:"ESTIMADO",value:cost,unit,count},
  roi:{status:value==null?"INDISPONIVEL":"ESTIMADO",value,
   reason:count?count.toLocaleString("pt-BR")+" retiradas × R$ 55,00. "+(valued?"Estimativa sobre o valor recuperado.":"Sem avaliação dos equipamentos."):"Sem retiradas no período."}
 };
};
