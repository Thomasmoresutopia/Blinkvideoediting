import sys,json,numpy as np,colour
q=json.load(sys.stdin);v=np.array(q['vals']);F=colour.models
f={'srgb':lambda x:F.eotf_sRGB(x),'slog3':lambda x:F.log_decoding_SLog3(x),'logc3':lambda x:F.log_decoding_ARRILogC3(x),'logc4':lambda x:F.log_decoding_ARRILogC4(x),'vlog':lambda x:F.log_decoding_VLog(x),'clog3':lambda x:F.log_decoding_CanonLog3(x),'log3g10':lambda x:F.log_decoding_Log3G10(x),'bmdfilm5':lambda x:F.oetf_inverse_BlackmagicFilmGeneration5(x),'flog2':lambda x:F.log_decoding_FLog2(x),'nlog':lambda x:F.log_decoding_NLog(x),'applelog':lambda x:F.log_decoding_AppleLogProfile(x),'dlog':lambda x:F.log_decoding_DJIDLog(x),'acescct':lambda x:F.log_decoding_ACEScct(x),'pq':lambda x:F.eotf_ST2084(x)/203}
o={}
for n in q['names']:
    try:o[n]=[float(a) for a in f[n](v)]
    except Exception as e:print(n,e,file=sys.stderr)
m={'sgamut3cine':'S-Gamut3.Cine','awg3':'ARRI Wide Gamut 3','awg4':'ARRI Wide Gamut 4','vgamut':'V-Gamut','cinemagamut':'Cinema Gamut','rwg':'REDWideGamutRGB','bmdwg5':'Blackmagic Wide Gamut','dgamut':'DJI D-Gamut','ap1':'ACEScg','rec709':'ITU-R BT.709','rec2020':'ITU-R BT.2020','p3d65':'P3-D65'}
o['_m']={}
for k,n in m.items():
    try:
        c=colour.RGB_COLOURSPACES[n];o['_m'][k]=[float(a) for a in colour.normalised_primary_matrix(c.primaries,c.whitepoint).ravel()]
    except Exception as e:print(k,e,file=sys.stderr)
print(json.dumps(o))
