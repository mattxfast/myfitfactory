# Réserve d’énergie · ER 0.1

Estimation de bien-être, sans validation clinique ni équivalence établie avec les scores commerciaux. Les paramètres expérimentaux figurent dans public/js/energy-model.js. Les données Google Health v4 sont agrégées par fenêtre de 900 secondes et remplacées par date locale à chaque import. La date de fin rattache le sommeil au réveil. Les journées de Paris comportent 92, 96 ou 100 intervalles. Les séances proviennent de myFitFactory. Une heure incohérente exclut la séance de la courbe mais conserve sa charge quotidienne.

## Pourquoi ces variables

La quantité de sommeil et la charge récente donnent du contexte à la récupération. Le pouls au repos et la variabilité cardiaque dépendent de nombreux facteurs individuels. Leur association à un ressenti élevé et à une absence de pas ne suggère qu’un stress possible. Voir [Bellenger et al., 2016](https://doi.org/10.1007/s40279-016-0484-2) sur la modulation autonome et [Walsh et al., 2021](https://doi.org/10.1136/bjsports-2020-102025) sur le sommeil des sportifs. Ces travaux ne valident aucun seuil ni aucune pondération de l’application.

## Calcul reproductible

Le modèle commence à 40 au premier signal exploitable et après plus de 24 h de coupure. Une nuit de huit heures sans pénalité apporte au maximum 56 points. Seize heures éveillées ordinaires en consomment environ 42. Ces hypothèses laissent une marge pour le mouvement. La recharge dépend de la proportion de sommeil dans la nuit, des écarts de VFC et de pouls, du déficit de sommeil et de la charge des sept jours précédents. Les références sont les médianes des 28 derniers jours, à défaut 90. Le besoin initial de huit heures est ensuite approché par le sommeil observé, ce qui peut sous-estimer une dette chronique.

La séance et le mouvement mesuré utilisent le maximum des deux débits. La charge en minutes pondérées tient compte de l’intensité cardio, du volume en kg et du pourcentage de 1RM disponibles. La disponibilité applique des pénalités de charge, de ressenti et de récupération à la réserve. La récupération par groupe est une approximation par mots-clés sur les mouvements détaillés, avec une fatigue résiduelle de 55 % par jour.

Une lacune laisse un trou dans la courbe. Après deux heures sans relevé, le score de fin devient indisponible. La confiance dépend de la couverture, des nuits, des mesures quotidiennes et de la durée de calibration. Les quarts d’heure couverts ne garantissent pas le port continu du bracelet. Les scores sont recalculés à la lecture depuis les agrégats conservés pour intégrer toute correction. Il n’y a pas de copie immuable des anciens scores. Comparer les tendances et le ressenti sur des semaines complètes avant de modifier les hypothèses. Aucune décision automatique de programmation.
