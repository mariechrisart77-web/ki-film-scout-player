/** v29: Entfernt nur die Buchstaben von "go to mycamtv.com" samt Kontur.
 * Die Form ist bei allen mycamtv-Sendern gleich; alle uebrigen Pixel bleiben transparent. */
const SHADOW = '/////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////v79/f39/v///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////v7+/f3+//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////z39fHu7u3u+f////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////758/Du7u/1+v////////////////////////7///////////////7+/////////////////////////////////////////////////////////////////////////////////////////////////////////////////v///////////////////////////////////////vTlvKeko7zi8fz///////////////////////////////////////78+fr7/v7//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////vbqw5qWlqbZ7/j+//////////////////////////////////789/T1+v///////////////////////////////////////////////////////////////////////////////////////////////////////v7+/v79+Pr7/v//////////////////////////////////+OjHc5qdkHDM5/j///////////////////////////7+/vz+/v7++vf18/P0+vv+/v///////////v7////////+/v7//////////////v7+/v////////////////////////////////////////////////////////////7////////9+/3/////////+erWcVNlZVGi4O35/v/////+///////////+/v39/////////fj18fDx9fr+/v7+/v7//////////v7+/v7+/v7+/v/+/v7+/v7+//7+/v7+/v7+/v////////7+/v7//////////////////////////////vv49PDv7+/t6+rt8vf8/v7+/vv5+Pj5+fz////////////////46talmP7/6G+11+v4/P////76+fj49/b3+v7////++/b29fP09vf18e/u6+jp7fHz9fb6/f39+/n28/T3+/7++/n29PT2+Pz+/////vv49PPy9Pn7/f/++/n4+fr7/v////////////76+vn3+fr6/v7///////7+/vr5+fj39fX4+v3+/vnx7vH2+vz+/v347tzAXZnBv3GLytzr8fX3+Pn4/v/////8+fbz8vL0+v/////9+/Xw7Ovr7O3v7+/w9fb5/v78/v789/f08e7v7/Dz9vn39/f29PPz9/Tz8vLx8vLy9fn6+vr59vLx8/f8/////////////////////////vv48efWycLFztTU09LT1+Tv8/T08Oni3tzg5u31+fv+//////////zu2r+Hm///6Gmgwdnn8Pn6+PLr5d/c2t3l7PP4+vv99/Py8fHw7+3p4+Hg3drZ2djZ3OLp7u3t6uPd297k6+/w6+Te2tnc4+71/P79+O/j29nb3+ju8vXx6eHe3+Lq8vn+///////++/bt5dzZ2t/n8PX6/v77+PLv7uro5+Lb2t7l7O/x8Onc19je5+zy9PTt38ijT6rOy3V5s8fY3+Li5enu9Pr7+/bw6uXj4+bq8/z///738/Dr5N/a1NLU1trh5uvu9ff09/by7erj2tXT1t3l7PDx8vLu6ePi4+Lh4N3Z2tvg5+jp6+vj3Nra4+rw+P3////////////////////++fDmxY1wg4KBbWZnZmdpcbXc4+XizqqHcW55lLvb6O/3/v///////vPepIFbo///6mBrgJS94uvt6uDJooFwbnmWvtrl6/H28/Dv7u3s6OHLpZubnrSugmxrbYi20dbStYRsam2GuNbZ1Jhsa2psj9bo8vX0686Ca2pqb7Hd4eDKm3dtbXGKu9/w+f7+/v747diufmhiZHCQxOLt8vHpyqulpazDrIFubHOTxdrd06x7a2x0l8bf5ubcsIFlSbPPzHRPbnySopydn6jL5u/y8Orcs6Gfn6zU6/X8+vbz7+jh1LqQb2lqbIaw0d7m7vDv7+zm2r+UcmxrcI262uTn6OfhwqSenaa+qH5ubnSTwNPW0KyAcXB1lsTh7fT7//////////////////737eCpd7Pi/P/94tDQ0NDQkorJ0MubcpfK0dDQtYF7vN7p9/7////+9uG8drC06P//+8ausJ94z9vczpV0m83Q0M+sen282+bs7+3s6+nm39OIT2VjTklOZouakG9TfqRxUGmIlIttU3i2uWVjmJ2VW6je6Orm3JRVk5qTVoXCvIZUXXuRl4twVmy45PH19fDjr2JYeZafno5rVYjO393QcVlkYkpRUnSSm4xpWpCmZVh3l6CRbl6VztHFaGBzicPRzqB1c29EO1dra1500+Lo5d2nUWptaUul4e3z8e3p5dvAfFdqjaOml3ZYcbTa4+jo5uDEgFtwlaqrmHRcfb3Y29fKbmBua09SWX6jrppzXY2iaGKIq7SheGKW1+n0/v////////////////nr3Kt03f//////////////q3muroOC2/7///////W3eKjY6ff7/fv25s+olP3//////////99tt8S7fZPj/v//////8qZwr9Ph6Ovq6efh1cR5dbi6j1aStb/CwLmfW0RcmrK4uriyoGFmmXNSrLu5enTL29/ZwmF6s7ahVYmYX1eQrbW5vby5qndXqtzm5dymUniqub6/v763n2N2wcW4Y5G6unhcpLzCxMK6lFBFc66/xMfHw6BdirWsX5fHyc/Q0c/Ly79iRIPIy7JhstDZ1sVyfcbLs2Gq1uXu7ejg1rRjZKPCzNHS0cu2eWCq0tvc17hoa63M1dfX1M61dWmwyMO0ZJ/PzoVmtdDY2NfNpVlKgsXZ3d7d17Fnl9rt+v////////78////++/cw3fN///659Hm+v//+9fFiGeRa5H1////+vf9////2HKr1OTq7u3p28Sckv3//////////99jnqZ2oPn////5+P3///3Ca7PT4Ojo6OfezLZveL3Asqm8vb2+wcG/pnyquLi2t7q6uqVVa3VCi7m8pFqjy9HJl1GhtrN+VHtUWqO5urm4uLy+vrmJWbHQz69SgrW8vLu6u7/Bv6pfhq6hWZTAwa2wwMHAwcPEw5iEvMTDw8bKy8qlVo2WVpzMzNDR0tDOzsNjR13B0cp1hr7IxKZSp9DNlGiwzNzl5+LVvGZru8zNzs3O0dLSy4les8rLvGpyx9na2NTS1NbXzoZkq7GiXaPV1sDC1tTU19na2auU1N3c2tvf4N+3ZLfi9/////////v4///+9OTNmYf3//WLTERKifX/+X87R2Ztb+j///jEfGKc4v7//rZqutPh6ern28KYbaqw3v//972trptYinR+9f//9r53ZqPo/v/7pXvC1+Lm5uTbx6tmd77Av7yhb1dqob/Bvrq5oXBVYpS3u7mHSWpOWrG8unFxt76zZGuxuKdUWVVKoLi6roVeVHGgu762dG+1t3Fgrrq2kGBJVYm5wMCWVY6NUJTBwsO9lWhZeK7DxcPBwZ1rV3Svy83GdWODTW2Poc3S0a6QkohQTkCj0dKcYam5tIBawNDIb3etydni4NrJfmO4y869jWVfg7jQ0ch3dq+weWjD2tzJlGlhhrvU18t2cpyQU6bW2dfQpnJihsHZ3NrZ2rR6YX/A3eLcgojY7/7///////39///+8t7Cfo7//7k/V11WPrf//4hEYmlRt///+ZxBREpBWdP///J7mcjb5uro28OkbE86pv//6VE6RVBpfV/L///1i0JISkBl4f//7XWkzNvl5ePaxqhjd77Av55SSk9FUajBwb+nWEZNREqZurujSV9dQJW9vZhXnKqWS5C3uYlCVz13tLuwa0dRUkZLm7u7n1eRm1CEtriPRUVMRD+Mv8GwVnR/S5XCw7+RTE1QQmm6xMXEmlBKTkJdus3Ml1R4Y1VPW8HSznlDT1JQWD94zNO8W42po198ytG2WYawy9vi3dCyVJLLzr5uR01PRFuyz9GpV42TUpzX3Ml2S05NQ2C519mwVoCBT6fY2NWgTkxNQnLN29zdsFpOTkNlzOHgpXTK6f3////////////879i6dYv//4pBZGZjQYr//4dHZGBO5P//101caWtoTID5//+peLrP3+Xm3Mmxk3hPqP//6VpcbXl9cG7w///BRWJrbGdNlv3//pB7vtTi5uPZxKdid7/Au21MZ2hiPIHAwbx7SWJlYkFttruwUFhnRWu6v7Rjb5RpWKu5smFHTUCeurqLSmhycm5OVouSjExwiEBdc3FKRlRUVD9eusC5YmRxR5XCw7FaXW1tYEOexMW8ZFNnaF8/mczOrFBzeXJgVcDRzXVPam9xbFRQwNPMcGqVhkynz8+RX5a10eDk2cWSVbfPzopKY2tsaEdmm6KVTHJwWMPc2pJOZGloYkR20NrQaWV1SqfX2MRjWGdnXEet2dvTclhral5CqeDivGW54/v////////////77dW2eoz9/8RFYWxjRsL//YdRaVqA+v//lE1wfYF9bVrl///Yaq3J3ebp4tO+ooZWp///6FpsgIiHZIr+//+TWXeCg3tnXOn//7dpss/h5uHXxaZid8DBslRld3p0TG7AwrVcYXR3dFRZtLy0V1ptXEehvb+RTXJGhLe5k0ZSQ1WuurVlY4CLj4t5VUtMTll7hGRKOykmMzs8PTtitsG7aVtoQZXDw55Oc39/dkmKxcawT2x5eHRMg83OtVN6gn5qVMDRznVYfYiMg25CntHTnVeBZGDE0cFmdKG/1+Tk1Lx0bsbQxmNgeoOGgWxRTU1PVXBWc9Ld0mlle4F/dlxNxdvYhVJqRqfY2rBSc3x7c0uX2dzEV299fXRMj+HkyGSx4fz////////////67NS0iWnr//mfV05Znfj/6mJjb1qL////iluCkpiTgF3g///gXqTE2+Pn5dvJrZFbp///6F12jpaSYor///qCbIqYmY95UOD//9Vlrc3g5uPZxKZid8DBr1JziIyFWGzBwrNXboKGgF5XtL21WmB1b0d1vMGwVUhJpbm1bElcRVuyurFddpSjqKWYhn18f4SGgXJOOlt/mKWpqquxv8G8alhkP5XDw5lQgpCRhU+HxcatTnuKiYNVgM3Ot1V/i4lyVMDRzXZhj5+km4dWccrTvVlkSIPO0KZUhqrI3ebi0LZsdsrQwV10jpugmo19dnV1d3RPfNbdzWJ2jpaUiW1HwNzajUxlRKfZ261UhJKTiFOU2tzAVX6Oj4RVjOHky2ay4fz////////////569OzklqY+v//8+Lz///6lk9ydl+M////jGWRpaukjmLg///gWZ3C2OLn6uTVuZ1jqP//6GB/maCZZYr///h+d5qrq5+FUt///9xjp8nf5uXbxaZid8DBrVSAl5yVYW3Bw7JYepGWjmdZtL22W2aAfWFKrMC+fi1utbqjTVxmS16zuq9cgaW4vrutmo6Ki42NhFdDj7e9vsDBwcHBwMK9aldjP5XDw5dUkqKklVaHxcesUYeampNdf8zOuFaElZR6VsDRzHdqobS7s5x0TrbTz3RCQKjRzoBclbPN3uPeyq9neszRwF1/oLC3sKGPg398eXRNftfdy2KDn6momnpHvdzbkEheQKjZ26talKapnFyU2tu+WYyfoJRejOHky2Wp0+/+//////////7469S1lV9Z7P////////WZSm1+gGeH/P//k2KYrrSskmTk///bXZ3A1+Tr7+rcxKdnqf//6GGCnaSbao3///6SdKCxs6SGYuj//7tepMTd5ubdx6hid7/BrlWHo6qgZ23BwrJYg56kmW9Ytb62W22Mi3xGhL3Ap2Gaubd+UG5wU1ixurNieazAyMSwemZkZGuIeUWOt7yodVNJRkV3vMK8alRfPpXDw5dZnrCxoFuGxceqVJGmp55igM7OuFiJnZuAVsDQzXhsprvHwauLS5DR0p01XMHSvmB0nbfL19vVwqZjcMjRxWJ6p7zDup5sX1xbX3BPc9Td0Gh/prKxoXlPwtzah0hcQKjZ26tfobO2qGKU2ty+W5asraFkjOHky2KfyOT4///////////979azgF3T//rRwcDBqGFBZ36KjHda6f//yV6TqbCnfXj0//+yY6HB2ebu8u7fyaxrqf//6WJ/mp+ZdXv2//+xYJmsraBxkfz//5FipMLa5effyalkd7/BrlaJp66lam3Cw7JYhqOqnnJZtb62XHKWmY9kV7C/u6Szu6lZZ31/ZUunubl+XqS7xcCHRVxfXDtrZVStu7ZrPkZKRjN5vcK8alNfPpXExJdaobW2o12GxceqVJSsrKFjgM7OuFiLoJ6DVr/RzXhrpLvJxrSZYWfJ0btTis7QnVaFobO8q6aprplpXL/RznxhoLa9s25KZ2lkOWNYXMrc2oJlorCvnWFpzdvWclBeQaja26tgpLe4qWGU2ty+XJmxsqdpjOHkzGKdxuT2///////////97dKeZNT//8I1DhIZK0ljdouWlohXyv//+Y5ckJuDW87///iFdaXC2efx9PDiyq5vpv//8mtWcnqHfVnc///xcmSTmHRY2v//8XB7p8PY4ePeyalkd7/BrVaLqbGna23Cw7JZiaatoXNZtb62XXafp6CFRY+/v767u4lQgY+RgUiKubumUGadqIdJira5p1RwWmK2vLJbRFFNN0ynwMK9alRfPpXExJdbore3pV6HxceqVZWtraFjgM7OuFiLoaCEVL3Qz4BKdIinwbijfk6v0s2StdPLdGSPoqJiS15QW4RxRqjS0a5RapieeU+gzNCyUmtkRLHc3rdTbZWUa0uj1tzEW19jQqja3Ktgpbm5qWGT2ty+XJqzt61qjOHjy2Gdx+T4//////////704siHmf3///vYuriidl9MYo6dnJNue/T///GnbWp/0P3//8ZUh6rF2+rz9/Tmz7F6nf///9ysmoVYeFaL+f//6Jxra4jY////tFiOrsja4eLcyKhjd7/BrVaLqbKmam3Bw7NZiaaupHVZtb62XXeksq2YXWK4v768sWFnk6CilGBXqrq5nWZJSFOEtLy6gVJzWFmxvLqOTD0/XJ27wMG8alVgPpXExJdbo7a3pl6GxceqVJStrqBigM3OuFmMo6OJTKzQ0LeAZV5Oq7WnjVF/zdHHztO3V3WSn3FcssS4Z1xySHLG0cypaU9NXpnJ08yDWHNuS3fO29iwbFFNYZ3M19KJV29sRajb3Ktgpbe4qmCT292+XJq0u65qi+Djy2GcyO3+//////////vv3MCOWa75///////+/PnUfGaaopyGUJ76///++/v8////4GRol7PL3+vz/frr1baNb+r////+/t5WdGdKs/z///77+/3////ZWm+buc7c5eXcx6hidr6/qlSNqrOpbG3Aw7JYiaevpXZZtLy0XHqot7alfUeHuL28llSEpLK0pIRJdbG6ubSpqbG6vb2fUmN1Z0SXur29r6esub6jtMG8alZhP5XCw5VapLe3p16GxMapVJStr6Bjf8zNuFmOpqeVUYHKz8/Nx7ZfobKrlmVXv9DR0tCWWIWXnWB/yc/OkFNyYUWMytDQyL/AyM/S0aFTb318aUmT1Nzc0cO/x9DX1aBTbnx3SafZ26lgpba3qmGS2du9W5u3vq1mit7hyWCg0vX///////////vu2ruTVX/3///+////////9otwo6SYfk+b9v////////7XX1+LqMHU4+33/v3x276fY47y/////99Vd3ZmSqj6/////////MxZY4ynw9bh5uXcx6did77AqlSOq7SpbW3AxLNai6ivpndatLy0XX2tv7+vklFRs763a2KZtcfLu6B6RW+qt7i6vL69uZRTYH2Bf1JWp7y9vsDCwZhVncC9aldiQZXCw5Vbprm7qV+FxMapVJWusqNjf8zOuFqPqK2fdUyXx87Pz71gm7GxoYFIoc/S0sZucJKbnGNpwcvHelh5dWBDh8PQ0dPV1NPMnFZmho+Ph2hFjc/c29jV09XNmFZpgouDTqfZ2qhgpLa3qmKS2Nu8Xp+7wKpmit7hyWOn2Pf//////////vvu2riGZN///bJiYF1gouz//91jmamnmXtVY6zc8vbrzYhVZIWeus/b5e33///45s2yj15elsbJya1WgYZ/aE1rud/09ufGeVJmhqC4ztzi5ubfy6tmXZCTg1KRrrasc1mSlolTjqyzqXtMiZKMU4O0x8a1lEx9vL6kU36pyNre0LaZdlBQeJiipqGQZ09lhpSal4FUVICfp6efeko2a5GPWV1oQ3KVlnVfq76/rWJmlpmCVpqxtKhoZJudjFeXtLqxmWxOYoaZn5JZmba8spddZpuhoIpZhp2jn4BNbIt1VnOHhn9mSlyMrbm6tZxtUWeHm6anoI5rTmKWt766sJVpV3CKlpuSU3+nqINgqLm6rGNwpaiRX6bBv6lqbKitm2Ks1fH+/////////f7w2bV0mP7/6ltKUVBLOo/8//V/k7C4rpqAYkdLXmJZSVd2jqCyytzm6u73///98t7EqotpT0ZFSFFyk5yXiHFYQ0xeYFRHVnSMnrPG1eDj5ebh0LOCV1ZWWWucs7qxjV5dWlxpnbO6sZFcWVlbZZe8zcu5gVClv7t+W5S41uXq38qym4JmS0FAQUBGV3SQpLC0saGGZEpAQkJDTlxYTVNXW3N7YlZcXGGDtcXFtIJYWltedqe5u6+JXl1cYHWsxMvErpZ4W1JVV19tpb7Gv6mGWVZXWF1ymquxrJl6W1heeJCbnJaJdVlIQ0VFQ0lXbomfs76/uKaQeV1KRUVFREtdepGirK6mel5gYGOAssHCs4JdYGBmgbfKw6+FXWFjZ3y21vH+//////////7x2rZspv//4U9dY2RiTmbw//qJkLnIxLahjXtwbG5zfoubrrzJ2+bs7e/5////+uvYw6iOfnV1e4WXqrazpJGCdWxpam94hZantsXT3eLk5ubk1r6hiX9/hpaqvMS9qpWKh42bscHGvaqUhoKGmK/F0cy0XXG6v6xbe6fI4vH48N7Lt6KShHl0dHd9iJqsv83SzL2mk4R5d3Z5fYB+foCFjJCSjouJipWsxNHRwqqRh4WOorfFx76tl4uJkKTA0trWxrKcioB8gIqdtsnSzb2nj4J/goubrrvDvq+cj4qPmqm0trCjk4R5cnBwcHeCj6S4yM/Tz8CrmIh9c25tb3iInK69xcK8rJiNjJeqwc3OwamTiouZs8rVy7unmZKSmavG4Pf///////////3w2LVtov//8XhIWmBXQZn7/+xtlL/U2tLCr56UkJCYpLG/zdTa5ezw8PL6//////rs28ayoJiWmqSvv8zMvq2glo+MjZGbqLjGzdXd4+Xm5urp38y2pZyZn6y5x8/MwLKppqizws7Tzb+vo6CkssLO0sigTpu/volUkrTU6vb+++7g0sO0p56ZmJufqbnK2uTn5NjFtamfnJ2eoqOhoaSnq62vrqqnqbLC1t7d0sCto6KpucrU1tDDtKqor73O3uXk2su7rKGeoqm2xtTb2c7Ar6Shoqu3w8vQzsW5rquvuMPLzcm/sqWclZOSk5qksb/M1tze3dTGt6melpCOkpupucnV2NLLw7isqrPD09rb0cGxqKi2zd/j18zEvLKutcbZ7Pz///////////3v2LV6gvf//+elYkxrtPP//7lZncPe6ejdzb6zsLC6yNPd4+Tm6/Hy8fT6///////57dzLvLWztr7G09/f0sO6s62srbK7xtPb3N/i5ufn5+vs6NvKvLWytr/I1d3d1s3Gw8TK1Nzf3NLHvru+x9DV0cB0ZrS/tmZrosHd8fz///nv5tzQx8C7urzAx9Tg7fT19Oze0snBvr/Aw8XExMTEyMrMzMjDxMvX5ezq4dPEvb7E0dzh4+DYzsXEydPf6/Dv6t/Tx768v8TN2OLm5d/VysK/wsfP19ze29XOx8bJztTa3drVzsO7tbW0s7jCztji6Ozt6uPZzsS8tbCtsbjE0t3j5eDY1dLLyM3Y5Onp4tbKw8PQ5fHv4eDf1srHztvq+P////////////7v2riLUar7///+8+/1/v//3WZ3p83s+vz15trRz9Pe6vH39/Ls7/Py8/b9/////////PLh0s7Oz9XZ5e/u49fQzMrKzNLa5Ovt6OXl5ufn6Oru8Onb0s3LztTY4+vs6OPf3t7g5Ojq6OPc2NbY3N7bz6lQlL7BmViMs9Do+f/////8+PLr5N/c2tze4+vz/P7+/vzz6+Xg3d7g4uPi4uDg4+Tk5OLd3eLp8fj47uXc2Nre5ert7+/r5uHg5Onw+Pv79e/n4Nzb3d7h6O/x8O7p4t7c3uHl6ejp6eXg3N3f4ePm6uno5d/Z1tfY1dXb4unx9PX39fDq4tzX08/MztTd5+zv8O3n5Ons6enu9Pr58+vk3t7p+v748Pj26d7f5vD6/v//////+/7///7y4cGbdVSM3Pz///////CyYWOQsdf1///++O3m5Ov2/P7///nt7vHx8vb9//////////7y4NnZ3OHj7Pb26+He3dze4ufu9vv57ufl5OPk5Ojw9PDm4N7c3eDj6/L08/Lx8O/u7u7w8O7r6enq6ubfz4ZOoK+rbmmev9vv/P////////77+ff29fHw8/n9///////++/n39fX3+Pf08/Hx8vHx8e/t7O/y+f7++vLr6uvu8PLz9fj6+fb0+Pr8/v///fnz8O3v8e7t8vj6+vr59vX29fT19fHx8vHv6unq6+7y8/b28vDu7e7v7ert7/L19vb5/fn08e/s6OTg4OXs8fT09PLv7vP9/Pr7/v///fr38O/4///7+//98u3v9v3///////748vf++/705cimjXNVVn+NlJaTiGdJZIWfvd/4////+u/p6PD9/////vTo6Orr7e/4//////////705N7c3+Hj7PX169/e3+Hk5+z0/P/57Obk4uDf3+fx9fHm4eDe3+Di6vT7/Pz59fLx8fDx8fHw7+/y9O7izn8+TU5MTIexzeT1/v////////////////38/f/////////////////////+/fz7+/r3+fb08/b5/v////nz8vP19/f3+v7////+//////////78+vn7/vv5+/7///////////7+/vbz9Pb07+/z9Pn9/f/8+fbz8/n8+/T19/f6+vb2/P77+Pv68+3p5uvx9Pb39vX1+fr//////////////Pv+///////89/X3/v////////3y7fT++/747NSznZGJe2xiXl5cXGd4ip60zen7////+u/q6vL+/////vHm5efo6Ov1/v////////7y5N/e3+Hi6/f16d7f4eTm6O73/v716+Xl5ePi4+fv9fHm4uLh4uHh6vj////+9/Tz8vHx8vPz9Pf8/fPl0bOTgnx/j6nE3e/8///////////////////////////////////////////////////+//77+f3///////z29vb6/v78/v////////////////////////////////////////////n09vn29vj+/v////////z2+P7///v8/v7+/P79/f///v///Pbv7O/3+/3+/v7+/////////////////////////////v7+//////////rw7fP9/P/+9d7DtK+tpJiRkJGOiYyZqLfF2fP+////+u/q6u/7/////vLl4+Tk5enz/v////////7y5ODe3uDh6/X16+Dg4uPl6fH8///57eXl5OXm5uvx9vDl4eHg4uHh6/f+////+/fz8fHx8/X4/f////fq2sWyop+jscLX6vj//////////////////////////////////////////////////////////P7///////z39vj8//////////////////////////////////////////////////z19vj5/v////////////75+/////3//////Pr+//38//////318PL8//////////////////////////////////////////////////3y7fP+/P7++OPLw8bKwrmxr7Gup6izv8nR3/f/////9+vn6e76/////vLj4ODh5Ony/v/////////04+De3d7i6vf3697f4ePl6fH8///87eTi4uPk5ev3/fLk397f4OLk7vv///////349PX2+f3///////rw5dfKwL3Ay9jn9v7////////////////////////////////////////////////////////////////////+/P7///////////////////////////////////////////////////36/P7////////////////+//////7//////v39//78//////718PP9///////9/f///////////////////////////v3+//////////7z6/D7/P799+XT0d/j4NzZ19XQxsPK0NXY4ff////+8ufi5u/9/////vHi3t3f4uXw/f/////////z4t7d3Nze6PX26t3d4OLl5+75///66+Lh4ePj5O38//jo397g4uPm8f7////////+/P7+//////////768+zl393g6O72/v///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////v////////////309Pz////////////////////////////////////++vj6///////////77+35/f//+/Lp7fX2+Pf29fPv6eTm5+jp7/v////+8+3v7vL8//////jv7evr7+3y/P/////////58O3r6+rr8/v79e7u8PHx7vL8///99e/v8PHy8Pb9//zz8O7t7e/y+P///////////////////////////vr49/b2+fz+//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////75/P////////////////////////////////////////7/////////////+/b6//////7+//79/////////v7+/v7+/v7//////f3//v3+///////+/v7+//79/v////////////7+/v7+/////////////v3////////////////+//////7+/v7///////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////z///7+';
const W = 600;
const H = 75;
const CORE_RLE = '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';

interface Plan {
  core: Uint8Array;
  targets: Int32Array;
  sources: Int32Array;
  weights: Float32Array;
  pinkSamples: Int32Array;
  gain: Float32Array;
  shadows: Int32Array;
}

let plan: Plan | null = null;

function getPlan(): Plan {
  if (plan) return plan;
  const core = new Uint8Array(W * H);
  const raw = atob(CORE_RLE);
  let pos = 0;
  let value = 0;
  let run = 0;
  let shift = 0;
  for (let i = 0; i < raw.length; i++) {
    const b = raw.charCodeAt(i);
    run |= (b & 127) << shift;
    if (b & 128) {
      shift += 7;
    } else {
      if (value) core.fill(1, pos, pos + run);
      pos += run;
      value ^= 1;
      run = 0;
      shift = 0;
    }
  }

  // Kontur und Kantenglaettung mit einbeziehen, nur entlang der Buchstabenform
  const mask = new Uint8Array(W * H);
  const offsets: number[] = [];
  for (let y = -5; y <= 5; y++) {
    for (let x = -5; x <= 5; x++) {
      if (x * x + y * y <= 27) offsets.push(y * W + x);
    }
  }
  for (let y = 5; y < H - 5; y++) {
    for (let x = 5; x < W - 5; x++) {
      const i = y * W + x;
      if (!core[i]) continue;
      // Schrift liegt mit Abstand innerhalb des Ausschnitts
      for (const o of offsets) mask[i + o] = 1;
    }
  }

  // Geschlossene Innenraeume der Buchstaben (o, a, e usw.) ebenfalls fuellen
  const outside = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  let head = 0, tail = 0;
  const visit = (i: number) => {
    if (!outside[i] && !mask[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < W; x++) {
    visit(x);
    visit((H - 1) * W + x);
  }
  for (let y = 0; y < H; y++) {
    visit(y * W);
    visit(y * W + W - 1);
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % W;
    const y = (i - x) / W;
    if (x > 0) visit(i - 1);
    if (x < W - 1) visit(i + 1);
    if (y > 0) visit(i - W);
    if (y < H - 1) visit(i + W);
  }
  for (let i = 0; i < W * H; i++) if (!outside[i]) mask[i] = 1;

  // Weicher dunkler Schatten um die Buchstaben: Hintergrund aufhellen statt einen Kasten zu zeichnen
  const shadowRaw = atob(SHADOW);
  const gain = new Float32Array(W * H).fill(1);
  const shadows: number[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = Math.max(0, Math.min(299, (x + 0.5) / 2 - 0.5));
      const sy = Math.max(0, Math.min(37, (y + 0.5) * 38 / H - 0.5));
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const x1 = Math.min(299, x0 + 1), y1 = Math.min(37, y0 + 1);
      const fx = sx - x0, fy = sy - y0;
      const v =
        shadowRaw.charCodeAt(y0 * 300 + x0) * (1 - fx) * (1 - fy) +
        shadowRaw.charCodeAt(y0 * 300 + x1) * fx * (1 - fy) +
        shadowRaw.charCodeAt(y1 * 300 + x0) * (1 - fx) * fy +
        shadowRaw.charCodeAt(y1 * 300 + x1) * fx * fy;
      const k = v / 255;
      const i = y * W + x;
      if (k < 0.985) {
        gain[i] = 1 / Math.max(0.35, k);
        if (!mask[i]) shadows.push(i * 4);
      }
    }
  }

  const targets: number[] = [];
  const sources: number[] = [];
  const weights: number[] = [];
  const dirs = [[0,-1],[0,1],[-1,0],[1,0],[-1,-1],[1,-1],[-1,1],[1,1]];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (!mask[i]) continue;
      targets.push(i * 4);
      let sum = 0;
      const local: number[] = [];
      for (const [ddx, ddy] of dirs) {
        let found = -1;
        let weight = 0;
        for (let d = 1; d < 100; d++) {
          const xx = x + ddx * d;
          const yy = y + ddy * d;
          if (xx < 0 || xx >= W || yy < 0 || yy >= H) break;
          const j = yy * W + xx;
          if (!mask[j]) {
            found = j * 4;
            const dist = d * (ddx && ddy ? 1.414 : 1);
            weight = 1 / (dist + 3);
            break;
          }
        }
        if (found >= 0) {
          local.push(found, weight);
          sum += weight;
        }
      }
      for (let k = 0; k < 8; k++) {
        if (k * 2 < local.length) {
          sources.push(local[k * 2]);
          weights.push(local[k * 2 + 1] / sum);
        } else {
          sources.push(0);
          weights.push(0);
        }
      }
    }
  }
  const samples: number[] = [];
  for (let i = 0; i < W * H; i += 3) {
    // rechter Teil: rosa "mycamtv.com"
    if (i % W > W * 0.31 && core[i]) samples.push(i * 4);
  }
  plan = {
    core,
    targets: Int32Array.from(targets),
    sources: Int32Array.from(sources),
    weights: Float32Array.from(weights),
    pinkSamples: Int32Array.from(samples),
    gain,
    shadows: Int32Array.from(shadows),
  };
  return plan;
}

export class LetterInpainter {
  private input = document.createElement('canvas');
  private output = document.createElement('canvas');
  private ictx: CanvasRenderingContext2D | null;
  private octx: CanvasRenderingContext2D | null;
  private out: ImageData;
  private last = -Infinity;
  private visible = false;

  constructor() {
    this.input.width = this.output.width = W;
    this.input.height = this.output.height = H;
    this.ictx = this.input.getContext('2d', { willReadFrequently: true });
    this.octx = this.output.getContext('2d');
    if (!this.ictx || !this.octx) throw new Error('Canvas nicht verfuegbar');
    this.out = this.octx.createImageData(W, H);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    r: { x: number; y: number; w: number; h: number },
    dx: number, dy: number, dw: number, dh: number,
    now: number,
    tile: boolean
  ) {
    const ictx = this.ictx!;
    const octx = this.octx!;
    if (now - this.last >= (tile ? 200 : 80)) {
      this.last = now;
      const p = getPlan();
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      ictx.drawImage(video, (r.x / 100) * vw, (r.y / 100) * vh, (r.w / 100) * vw, (r.h / 100) * vh, 0, 0, W, H);
      // Wirft bei fremdem, nicht lesbarem Stream; dann zeichnet Kombi hier nichts.
      const src = ictx.getImageData(0, 0, W, H).data;
      let pink = 0;
      for (let k = 0; k < p.pinkSamples.length; k++) {
        const i = p.pinkSamples[k];
        const R = src[i], G = src[i + 1], B = src[i + 2];
        if (R > 100 && R - G > 55 && B - G > 10 && R > B + 30) pink++;
      }
      this.visible = pink > p.pinkSamples.length * 0.18;
      if (this.visible) {
        const dst = this.out.data;
        const { targets, sources, weights } = p;
        for (let k = 0; k < targets.length; k++) {
          let R = 0, G = 0, B = 0;
          const base = k * 8;
          for (let j = 0; j < 8; j++) {
            const wt = weights[base + j];
            if (!wt) continue;
            const s = sources[base + j];
            const g = p.gain[s >> 2];
            R += Math.min(255, src[s] * g) * wt;
            G += Math.min(255, src[s + 1] * g) * wt;
            B += Math.min(255, src[s + 2] * g) * wt;
          }
          const i = targets[k];
          dst[i] = R;
          dst[i + 1] = G;
          dst[i + 2] = B;
          dst[i + 3] = 255;
        }
        for (let k = 0; k < p.shadows.length; k++) {
          const i = p.shadows[k];
          const g = p.gain[i >> 2];
          dst[i] = src[i] * g;
          dst[i + 1] = src[i + 1] * g;
          dst[i + 2] = src[i + 2] * g;
          dst[i + 3] = 255;
        }
        octx.putImageData(this.out, 0, 0);
      }
    }
    if (this.visible) ctx.drawImage(this.output, dx, dy, dw, dh);
  }
}
