/* Les gages — la liste de tous les gages. C'est le seul fichier à modifier pour en ajouter.
 *
 * Deux sortes de gages :
 *
 *   nombre('Fessées', 'fessée', 'fessées')
 *     → sur la roue : « Fessées » ; résultat : « 1 fessée », « 37 fessées »
 *     (le nom sur la roue, puis le singulier et le pluriel pour la phrase du résultat)
 *
 *   duree('Massage du dos', 'de massage du dos')
 *     → sur la roue : « Massage du dos » ; résultat : « 45 secondes de massage du dos »
 *     (la suite de la phrase après « … secondes », avec son « de » ou « d' »)
 *
 * Les dés proposés dépendent de la sorte de gage (DES ci-dessous). Pour un gage précis,
 * on peut donner ses propres dés en dernier : duree('Étranglement', "d'étranglement", [5, 10, 15])
 *
 * Une famille a soit une seule liste commune (`tous`), soit une liste `lui` et une liste `elle`.
 * Une famille sans aucun gage s'affiche « Bientôt » et ne peut pas encore être choisie.
 * 2 gages minimum par liste, 30 au maximum (au-delà, la roue devient illisible).
 */
(function () {
  'use strict';

  // Les dés proposés : nombre de faces (le tirage va de 1 à ce nombre)
  var DES = {
    duree: [10, 30, 60, 120],     // en secondes
    nombre: [10, 20, 50, 100]     // nombre de fois
  };

  function nombre(nom, un, plusieurs, des) {
    return { nom: nom, sorte: 'nombre', un: un, plusieurs: plusieurs, des: des || DES.nombre };
  }
  function duree(nom, suite, des) {
    return { nom: nom, sorte: 'duree', suite: suite, des: des || DES.duree };
  }

  window.GAGES = [
    {
      id: 'sensuel',
      nom: 'Sensuel',
      desc: 'Bisous, massages, caresses.',
      tous: [
        duree('Bisous dans le cou', 'de bisous dans le cou'),
        duree('Massage des épaules', 'de massage des épaules'),
        duree('Massage des pieds', 'de massage des pieds'),
        duree('Massage du dos', 'de massage du dos'),
        duree('Caresses du dos', 'de caresses du dos'),
        duree('Caresses des cuisses', 'de caresses des cuisses')
      ]
    },
    {
      id: 'sadique',
      nom: 'Sadique',
      desc: 'Fessées, claques, pincements.',
      elle: [
        nombre('Fessées', 'fessée', 'fessées'),
        nombre('Claques sur le visage', 'claque sur le visage', 'claques sur le visage'),
        duree('Pincement des tétons', 'de pincement des tétons'),
        nombre('Claques sur la chatte', 'claque sur la chatte', 'claques sur la chatte'),
        duree('Étranglement', "d'étranglement"),
        duree('Tirage de cheveux', 'de tirage de cheveux')
      ],
      lui: [
        nombre('Fessées', 'fessée', 'fessées'),
        nombre('Claques sur les fesses', 'claque sur les fesses', 'claques sur les fesses'),
        nombre('Claques sur le visage', 'claque sur le visage', 'claques sur le visage'),
        duree('Étranglement', "d'étranglement"),
        nombre('Claques sur les couilles', 'claque sur les couilles', 'claques sur les couilles'),
        duree('Pincement des tétons', 'de pincement des tétons')
      ]
    },
    {
      id: 'sexuel',
      nom: 'Sexuels',
      desc: 'Léchages, caresses, combos.',
      elle: [
        duree('Léchage du gland', 'de léchage du gland'),
        duree('Léchage des couilles', 'de léchage des couilles'),
        duree('Anulingus', "d'anulingus"),
        duree('Gorge profonde', 'de gorge profonde'),
        duree('Branlette', 'de branlette'),
        duree('Massage des couilles', 'de massage des couilles'),
        duree('Branlette + succion', 'de branlette et succion'),
        duree('Léchage des tétons', 'de léchage des tétons')
      ],
      lui: [
        duree('Masturbation du clito', 'de masturbation du clito'),
        duree('Doigtage', 'de doigtage'),
        duree('Léchage du clito', 'de léchage du clito'),
        duree('Anulingus', "d'anulingus"),
        duree('Léchage des seins', 'de léchage des seins'),
        duree('Doigtage + léchage', 'de doigtage et léchage')
      ]
    }
  ];
})();
