# Facturation des cours (issue #37) : écriture dans les DATA de l'entreprise et production des factures PDF
# avec le code d'edic (mêmes fiches, même gabarit que `iced facture`).
# Lancé par la section locale « Facturation des cours » (src/factures/api.ts), dans le dossier d'edic :
#   cd ~/Programmes/Icare_editions/edic && bundle exec ruby -Ku <ce fichier> chercher|produire  < JSON
# Réponse : JSON sur la sortie standard (dernière ligne).
#
# Journal ~/Library/Application Support/CAMI/factures/<mois>.json : ce qui est déjà écrit pour chaque élève
# (client, ventes, facture, PDF) ; une production interrompue reprend sans doublon.
require 'json'
require 'bundler/setup'
Bundler.require(:default)
CURRENT_FOLDER = Dir.pwd
require File.join(Dir.pwd, 'lib', 'required')
require 'commands/facture/lib/operations/produire_facture'
require_module 'report'

module Edic
  class Report
    # Comme l'original, sans ouvrir le Finder
    def build_in(path, **data)
      @data_template = data || {}
      File.write(path, ERB.new(IO.read(template).force_encoding('UTF-8')).result(binding))
    end
  end
end

PRODUIT_SOLO  = 36
NOM_BINOME    = 'Cours en binôme (1H)'
PRIX_BINOME   = 25.0
JOURNAL_DIR   = ENV['FACTURES_JOURNAL'] || File.expand_path('~/Library/Application Support/CAMI/factures')
DATA_DIR      = ENV['FACTURES_DATA'] || ALL_DATA_FOLDER

# Tests : DATA et dossier des PDF de remplacement (jamais les DATA réelles)
if ENV['FACTURES_DATA']
  [Edic::Client, Edic::Vente, Edic::Facture, Edic::Produit].each do |k|
    k.class_variable_set(:@@save_location, File.join(DATA_DIR, "#{k.name.split('::').last.downcase}s"))
    k.data_manager.instance_variable_set(:@last_id_path, nil)   # mémorisé au chargement avec le dossier réel
    raise 'DATA réelles en mode test' unless k.data_manager.last_id_path.start_with?(DATA_DIR)
  end
  Object.send(:remove_const, :EXPORT_FOLDER)
  Object.const_set(:EXPORT_FOLDER, ENV['FACTURES_EXPORT'] || File.join(DATA_DIR, 'exports'))
  FileUtils.mkdir_p(EXPORT_FOLDER)
end

def fiches(dossier)
  Dir[File.join(DATA_DIR, dossier, '*.yaml')].map do |f|
    YAML.safe_load(IO.read(f), permitted_classes: [Symbol, Date, Time], aliases: true)
  end.compact
end

def client_par_email(email)
  fiches('clients').find { |c| c[:email].to_s.strip.downcase == email.to_s.strip.downcase }
end

def produit_binome
  fiches('produits').find { |p| p[:name] == NOM_BINOME }
end

def prix(id) = Edic::Produit.get(id).prix_ttc.to_f

def aujourdhui = Time.now.strftime('%d/%m/%Y')

# Fiche produit du cours en binôme, créée à la première facture qui en a besoin
def produit_binome_id
  p = produit_binome
  return p[:id] if p
  produit = Edic::Produit.new({
    type: 'cami', stype: 'session', cout: 0.0, prix_ht: PRIX_BINOME, prix_ttc: PRIX_BINOME,
    url: '', date: aujourdhui, name: NOM_BINOME, is_new: true
  })
  produit.save
  produit.id
end

def chercher(entree)
  b = produit_binome
  {
    clients: entree['emails'].to_h do |e|
      c = client_par_email(e)
      [e, c && { id: c[:id], prenom: c[:prenom], nom: c[:nom] }]
    end,
    prix: { solo: prix(PRODUIT_SOLO), binome: b ? b[:prix_ttc].to_f : PRIX_BINOME },
  }
end

def produire(entree)
  mois = entree['mois']
  FileUtils.mkdir_p(JOURNAL_DIR)
  chemin = File.join(JOURNAL_DIR, "#{mois}.json")
  journal = File.exist?(chemin) ? JSON.parse(IO.read(chemin)) : {}
  noter = ->(uid, cle, valeur) { (journal[uid] ||= {})[cle] = valeur; File.write(chemin, JSON.pretty_generate(journal)) }

  entree['eleves'].map do |e|
    uid = e['user_id'].to_s
    j = journal[uid] || {}
    # 1. Client
    unless j['client_id']
      c = client_par_email(e['email'])
      unless c
        sexe = { 'F' => 'F', 'H' => 'H' }[e['genre']] || 'X'
        client = Edic::Client.new({
          prenom: e['prenom'].to_s.strip, nom: e['nom'].to_s.strip, sexe: sexe, email: e['email'],
          num_rue: e['adresse'].to_s.strip, ad_complement: '', code_postal: '', ville: '', pays: 'fr',
          note: '', date: aujourdhui, is_new: true
        })
        client.save
        noter.(uid, 'nouveau_client', true)
      end
      noter.(uid, 'client_id', c ? c[:id] : client.id)
    end
    client_id = journal[uid]['client_id']
    # 2. Ventes (une par type de cours)
    unless journal[uid]['vente_ids']
      ventes = [[PRODUIT_SOLO, e['solo'].to_i], [:binome, e['binome'].to_i]].select { |_, n| n > 0 }.map do |pid, n|
        pid = produit_binome_id if pid == :binome
        p = prix(pid)
        v = Edic::Vente.new({ edic_client_id: client_id, edic_produit_id: pid, nombre: n, date: aujourdhui, prix_ht: p, prix_ttc: p, is_new: true })
        v.save
        v.id
      end
      noter.(uid, 'vente_ids', ventes)
    end
    # 3. Facture (comme `iced facture`, paiement par virement)
    unless journal[uid]['facture_id']
      ventes = journal[uid]['vente_ids'].map { |id| Edic::Vente.get(id) }
      f = Edic::Facture.new({
        edic_client_id: client_id, edic_vente_ids: ventes.map(&:id), mode: 'vi', date: aujourdhui,
        longid: Edic::Command::Facture.define_long_id(ventes),
        montant: Edic::Command::Facture.define_montant_from_ventes(ventes), is_new: true
      })
      f.save
      noter.(uid, 'facture_id', f.id)
      noter.(uid, 'longid', f.longid)
      noter.(uid, 'montant', f.montant)
    end
    # 4. PDF (refait s'il manque)
    unless journal[uid]['pdf'] && File.exist?(journal[uid]['pdf'])
      noter.(uid, 'pdf', Edic::Facture.get(journal[uid]['facture_id']).produce)
    end
    journal[uid].merge('user_id' => e['user_id'])
  end
end

entree = JSON.parse($stdin.read)
reponse = begin
  case ARGV[0]
  when 'chercher' then chercher(entree)
  when 'produire' then { ok: true, factures: produire(entree) }
  else raise "commande inconnue : #{ARGV[0]}"
  end
rescue Exception => e
  { ok: false, erreur: "#{e.class} : #{e.message}", trace: e.backtrace&.first(5) }
end
puts JSON.generate(reponse)
